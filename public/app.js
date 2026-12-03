const form = document.getElementById('prompt-form');
const promptInput = document.getElementById('prompt-input');
const promptError = document.getElementById('prompt-error');
const submitBtn = document.getElementById('submit-btn');
const statusBadge = document.getElementById('status-badge');
const replyOutput = document.getElementById('reply-output');
const modelBadge = document.getElementById('model-badge');

let isSubmitting = false;

function clearFieldError() {
  promptInput.removeAttribute('aria-invalid');
  promptError.textContent = '';
  promptError.hidden = true;
}

function showFieldError(message) {
  promptInput.setAttribute('aria-invalid', 'true');
  promptError.textContent = message;
  promptError.hidden = false;
  promptInput.focus();
}

function setReplyState({ text, isError = false, model = '' }) {
  replyOutput.textContent = text;
  replyOutput.classList.toggle('has-reply', !isError);
  replyOutput.classList.toggle('is-error', isError);
  if (model) {
    modelBadge.textContent = model;
    modelBadge.hidden = false;
  } else {
    modelBadge.hidden = true;
  }
}

promptInput.addEventListener('input', () => {
  if (promptInput.value.trim()) {
    clearFieldError();
  }
});

// IME-safe Enter-to-submit (Shift+Enter inserts a newline)
promptInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    if (event.isComposing || event.keyCode === 229) {
      return;
    }
    form.requestSubmit();
  }
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (isSubmitting) return;

  const prompt = promptInput.value.trim();
  if (!prompt) {
    showFieldError('Please enter some text before sending.');
    return;
  }

  clearFieldError();
  isSubmitting = true;
  submitBtn.disabled = true;
  submitBtn.textContent = 'Sending...';
  statusBadge.textContent = 'Waiting for Groq...';

  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt }),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `Request failed with status ${response.status}.`);
    }

    setReplyState({ text: data.reply, model: data.model || '' });
    statusBadge.textContent = 'Reply received.';
  } catch (error) {
    setReplyState({
      text: error.message || 'Unable to reach the server.',
      isError: true,
    });
    statusBadge.textContent = 'Request failed.';
  } finally {
    isSubmitting = false;
    submitBtn.disabled = false;
    submitBtn.textContent = 'Send';
  }
});

// Check backend API key readiness on load so missing .env configuration is obvious immediately
fetch('/api/health')
  .then((res) => res.json())
  .then((data) => {
    if (data && data.hasApiKey === false) {
      statusBadge.textContent = 'Add GROQ_API_KEY to .env to enable live replies.';
    }
  })
  .catch(() => {
    // Ignore health check errors on initial load
  });
