addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.pathname === '/api/transcribe' && event.request.method === 'POST') {
    event.respondWith(handleTranscribe(event.request));
    return;
  }
  if (url.pathname === '/api/ask' && event.request.method === 'POST') {
    event.respondWith(handleAsk(event.request));
    return;
  }
  event.respondWith(new Response('OK', { status: 200 }));
});

async function handleTranscribe(req) {
  // stub: return a fake transcript
  try {
    // Normally you'd forward the audio to Workers.ai Whisper here
    return new Response(JSON.stringify({ text: '(stub) transcribed text' }), { headers: { 'Content-Type': 'application/json' } });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
}

async function handleAsk(req) {
  try {
    const body = await req.json().catch(() => ({}));
    const text = body.text || '(no text)';
    const reply = `Echo: ${text}`;
    // For prototype we return reply text; TTS done client-side (SpeechSynthesis)
    return new Response(JSON.stringify({ reply_text: reply }), { headers: { 'Content-Type': 'application/json' } });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
}
