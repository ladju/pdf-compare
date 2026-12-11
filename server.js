const fs = require('fs');
const express = require('express');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3456;
const HOST = process.env.HOST || '127.0.0.1';

app.disable('x-powered-by');

app.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

app.use(express.static(path.join(__dirname, 'public')));
app.use('/vendor/pdfjs', express.static(path.join(__dirname, 'node_modules/pdfjs-dist/build')));
app.use('/vendor/diff', express.static(path.join(__dirname, 'node_modules/diff/dist')));

app.get('/api/samples', (_req, res) => {
  const samplesDir = path.join(__dirname, 'public', 'samples');
  const v1 = fs.readFileSync(path.join(samplesDir, 'Service_Agreement_v1.pdf'));
  const v2 = fs.readFileSync(path.join(samplesDir, 'Service_Agreement_v2.pdf'));
  res.json({
    a: { name: 'Service_Agreement_v1.pdf', base64: v1.toString('base64') },
    b: { name: 'Service_Agreement_v2.pdf', base64: v2.toString('base64') },
  });
});

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

app.listen(PORT, HOST, () => {
  console.log(`PDF Compare app running at http://${HOST}:${PORT}`);
});
