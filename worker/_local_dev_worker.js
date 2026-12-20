const http = require('http');

const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/api/transcribe') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ text: '(stub) transcribed text' }));
    });
    return;
  }

  if (req.method === 'POST' && req.url === '/api/ask') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      let t = '(no text)';
      try {
        const parsed = JSON.parse(body || '{}');
        t = parsed.text || t;
      } catch (e) {}
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ reply_text: `Echo: ${t}` }));
    });
    return;
  }

  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('OK');
});

const PORT = process.env.PORT || 8787;
server.listen(PORT, () => console.log(`Local worker stub listening on http://127.0.0.1:${PORT}`));
