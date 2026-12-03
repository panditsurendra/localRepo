import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const ENV_PATH = path.join(__dirname, '.env');
const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_MODEL = 'openai/gpt-oss-120b';
const MAX_BODY_BYTES = 64 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

/**
 * Reads key/value pairs from .env without crashing if the file is absent.
 */
async function readDotEnv() {
  try {
    const raw = await fs.readFile(ENV_PATH, 'utf8');
    const parsed = {};
    for (const rawLine of raw.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const cleaned = line.startsWith('export ') ? line.slice(7).trim() : line;
      const eqIndex = cleaned.indexOf('=');
      if (eqIndex <= 0) continue;
      const key = cleaned.slice(0, eqIndex).trim();
      let value = cleaned.slice(eqIndex + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      parsed[key] = value;
    }
    return parsed;
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

async function getConfig() {
  const fileEnv = await readDotEnv();
  const apiKey = (process.env.GROQ_API_KEY || fileEnv.GROQ_API_KEY || '').trim();
  const model = (process.env.GROQ_MODEL || fileEnv.GROQ_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const portRaw = process.env.PORT || fileEnv.PORT || '3000';
  const port = Number.parseInt(portRaw, 10) || 3000;
  const hasValidKey = Boolean(apiKey) && apiKey !== 'your_groq_api_key_here';
  return { apiKey: hasValidKey ? apiKey : '', model, port };
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readRequestBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      const err = new Error('Request body too large.');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function extractPrompt(rawBody, contentType = '') {
  if (contentType.includes('application/x-www-form-urlencoded')) {
    const params = new URLSearchParams(rawBody);
    return String(params.get('prompt') || '').trim();
  }
  let data;
  try {
    data = JSON.parse(rawBody || '{}');
  } catch {
    const err = new Error('Invalid JSON payload.');
    err.statusCode = 400;
    throw err;
  }
  return typeof data.prompt === 'string' ? data.prompt.trim() : '';
}

async function handleChat(req, res) {
  const rawBody = await readRequestBody(req);
  const prompt = extractPrompt(rawBody, req.headers['content-type'] || '');

  if (!prompt) {
    return sendJson(res, 400, { error: 'Please enter a prompt before sending.' });
  }

  const { apiKey, model } = await getConfig();
  if (!apiKey) {
    return sendJson(res, 503, {
      error: 'Missing GROQ_API_KEY in .env. Add your Groq API key to the .env file and try again.',
    });
  }

  const upstream = await fetch(GROQ_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
    }),
  });

  const data = await upstream.json().catch(() => ({}));
  if (!upstream.ok) {
    const message = data?.error?.message || `Groq API returned HTTP ${upstream.status}.`;
    return sendJson(res, upstream.status >= 400 ? upstream.status : 502, { error: message });
  }

  const reply = data?.choices?.[0]?.message?.content;
  if (typeof reply !== 'string' || !reply.trim()) {
    return sendJson(res, 502, { error: 'Groq API returned an empty response.' });
  }

  return sendJson(res, 200, { reply: reply.trim(), model: data.model || model });
}

async function serveStatic(reqPath, res) {
  const relative = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, relative);
  if (resolved !== PUBLIC_DIR && !resolved.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  try {
    const content = await fs.readFile(resolved);
    const ext = path.extname(resolved);
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': content.length,
    });
    res.end(content);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EISDIR') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    throw error;
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');

  try {
    if (req.method === 'GET' && url.pathname === '/api/health') {
      const { apiKey, model } = await getConfig();
      return sendJson(res, 200, { ok: true, hasApiKey: Boolean(apiKey), model });
    }

    if (req.method === 'POST' && url.pathname === '/api/chat') {
      return await handleChat(req, res);
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      return await serveStatic(url.pathname, res);
    }

    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
  } catch (error) {
    const status = error.statusCode || 500;
    const causeMsg = error.cause?.code || error.cause?.message;
    const detail = causeMsg ? `${error.message} (${causeMsg})` : error.message;
    sendJson(res, status, { error: detail || 'Internal server error.' });
  }
});

const { port } = await getConfig();
server.listen(port, '127.0.0.1', () => {
  console.log(`Groq Prompt App listening at http://127.0.0.1:${port}`);
});
