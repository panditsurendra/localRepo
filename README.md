# Groq One-Page LLM App

A simple one-page web app with a text box and a Send button that sends your prompt to the Groq LLM API using the `GROQ_API_KEY` in `.env` and displays the reply.

## Setup

1. Copy `.env.example` to `.env` (or edit the existing `.env`):
   ```sh
   cp .env.example .env
   ```
2. Add your Groq API key to `.env`:
   ```env
   GROQ_API_KEY=gsk_...
   ```
3. Start the server (requires Node.js 18+):
   ```sh
   npm start
   ```
4. Open [http://127.0.0.1:3000](http://127.0.0.1:3000) in your browser.
