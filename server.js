import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { db } from './db.js';
import { config } from './config.js';
import { startScheduler } from './scheduler.js';
import { answer } from './chat.js';

// İstek gövdesini JSON olarak oku (en fazla 64 KB)
function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0, chunks = [];
    req.on('data', c => { size += c.length; if (size > 65536) { reject(new Error('çok büyük')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new Error('geçersiz JSON')); } });
    req.on('error', reject);
  });
}

const STATIC_TYPES = { css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', svg: 'image/svg+xml',
  png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', ico: 'image/x-icon' };

// JSON cevap göndermek için yardımcı
function json(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const path = url.pathname;

  if (path === '/api/health') return json(res, { ok: true });

  // Bu haftanın sayısı ve haberleri
  if (path === '/api/issues/current') {
    const issue = db.prepare('SELECT * FROM issues ORDER BY published_at DESC LIMIT 1').get();
    const rows = issue ? db.prepare('SELECT * FROM news WHERE issue_id = ?').all(issue.id) : [];
    const items = rows.map(r => ({
      id: r.id, date: r.date, source: r.source, url: r.url, category: r.category,
      ...JSON.parse(r.data)
    }));
    return json(res, { issue, items });
  }

  // Bülten asistanı: { question, history: [{role, content}], newsId?, lang }
  if (path === '/api/chat' && req.method === 'POST') {
    let body;
    try { body = await readJson(req); } catch { return json(res, { error: 'Geçersiz istek' }, 400); }
    const r = await answer(body, req.socket.remoteAddress);
    return json(res, r.error ? { error: r.error } : { answer: r.answer }, r.status);
  }

  if (path === '/') {
    const html = await readFile('public/index.html');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    return res.end(html);
  }

  // public klasöründeki stil, betik ve görsel dosyaları (örn. /styles.css). Sadece düz dosya adı; alt klasöre ya da dışarı çıkılamaz.
  const st = path.match(/^\/([A-Za-z0-9_-]+\.(css|js|svg|png|jpg|webp|ico))$/);
  if (st) {
    try {
      const buf = await readFile('public/' + st[1]);
      res.writeHead(200, { 'Content-Type': STATIC_TYPES[st[2]], 'Cache-Control': 'no-cache' });
      return res.end(buf);
    } catch { /* dosya yoksa aşağıda 404 */ }
  }

  json(res, { error: 'Bulunamadı' }, 404);
});

server.listen(3000, () => {
  console.log('Sunucu: http://localhost:3000');
  if (config.autoPublish) startScheduler();
});
