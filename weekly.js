/* Haber hattı: üç ayrı iş
   1) collect()        Kaynaklara bakar, yeni haberleri bekleme listesine (candidates tablosu) ekler.
   2) processNext()    Listeden sıradaki haberi VLM'e gönderir, sonucu kaydeder. Her haber bir kez işlenir.
   3) publish()        Geçen haftanın (Pzt–Paz) işlenmiş haberlerinden bu haftanın sayısını oluşturur.

   Sunucu (server.js) bunları arka planda kendisi çalıştırır (scheduler.js). Elle kullanım:
     node weekly.js            Topla + bekleyenleri işle (yayımlamaz). Durumu görmek için iyi.
     node weekly.js --force    Topla + işle + bu haftanın sayısını (yeniden) oluştur.
     node weekly.js --status   Sadece durum: kaç haber bekliyor, kaçı hazır.
     node weekly.js --reprocess  Talimat (prompt) değişti: geçen haftanın haberlerini yeniden işlenecek diye işaretle. */
import { readFileSync } from 'node:fs';
import { db } from './db.js';
import { config } from './config.js';
import { parseFeed, fetchText, fetchArticle } from './feeds.js';
import { processWithVlm, PROMPT_VERSION } from './vlm.js';

const log = (...a) => console.log(...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KEYWORDS = /robot|robotic|humanoid|manipulat|autonomous|navigation|slam|lidar|drone|exoskeleton|gripper|vision[- ]language|\bvla\b|\bvlm\b|\bllm\b|foundation model|reinforcement learning|imitation learning|embodied|perception|machine learning|\bai\b|artificial intelligence|neural|computer vision|edge ai/i;
// Türk kaynakları için robotiğe özgü Türkçe anahtar kelimeler
const TR_KEYWORDS = /robot|otonom|insans[ıi]|insans[ıi]z|\bİHA\b|\bIHA\b|\bdron|drone|lidar|manipülat|bilgisayarlı görü|görüntü işle|endüstriyel otomasyon|akıllı fabrika|kobot|cobot|exoskeleton|dış iskelet|sürücüsüz/i;   // "yapay zekâ" tek başına yetmez: Türk teknoloji haberlerinin çoğunda geçiyor
const ROBOTICS = /robot|embodied|manipulat|humanoid|locomot|legged|quadruped|grasp|dexterous|navigation|\bslam\b|lidar|\bvla\b|vision[- ]language[- ]action|world model|sim[- ]to[- ]real|autonomous (driving|vehicle)|\bdrone|\buav\b|teleoperat|imitation learning|motion planning/i;

/* Bekleme listesi: her haber burada bir kez yer alır (url benzersiz) */
db.exec(`
CREATE TABLE IF NOT EXISTS candidates (
  url TEXT PRIMARY KEY,
  tkey TEXT,                     -- sadeleştirilmiş başlık: aynı haber iki kaynaktan gelmesin
  section TEXT NOT NULL,         -- research | industry | turkey
  source TEXT, title TEXT, text TEXT, image TEXT,
  date TEXT NOT NULL,            -- haberin tarihi (ISO)
  fetch INTEGER DEFAULT 1,       -- işlerken haber sayfasının tamamı okunsun mu
  status TEXT NOT NULL DEFAULT 'pending',   -- pending | ok | rejected | error
  tries INTEGER DEFAULT 0, error TEXT,
  result TEXT,                   -- VLM sonucu (JSON)
  prompt TEXT,                   -- hangi talimat sürümüyle işlendi
  added_at TEXT, processed_at TEXT
);
CREATE INDEX IF NOT EXISTS candidates_status ON candidates(status, date);
`);

/* ---------- Tarih yardımcıları (Türkiye saati) ---------- */
const TR = 3 * 3600e3;
export function isoWeek(d = new Date()) {
  const l = new Date(d.getTime() + TR);
  const t = new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = t.getUTCFullYear(), n = Math.ceil(((t - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7);
  return { id: `${y}-W${String(n).padStart(2, '0')}`, number: n };
}
/* Bir önceki takvim haftası: Pazartesi 00:00 – Pazar 23:59. Örn. 23–29 Kasım arası herhangi bir an → 16–22 Kasım */
export function lastWeek(now = new Date()) {
  const l = new Date(now.getTime() + TR);
  const daysSinceMon = (l.getUTCDay() + 6) % 7;
  const monday = Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate() - daysSinceMon) - TR;
  return { since: new Date(monday - 7 * 864e5), until: new Date(monday) };
}
const fmtTr = d => d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', timeZone: 'Europe/Istanbul' });
const dayTr = d => new Date(d.getTime() + TR).toISOString().slice(0, 10);
const norm = t => t.toLowerCase().replace(/[^a-z0-9ğüşıöç ]/gi, '').replace(/\s+/g, ' ').trim();

/* ---------- 1) Toplama ---------- */
/* Hugging Face Daily Papers: verilen günlerin her biri için o günün makaleleri */
export async function fetchHfDaily(f, days) {
  const all = [];
  for (const [i, day] of days.entries()) {
    if (i) await sleep(1500);
    let list;
    try { list = JSON.parse(await fetchText(`${f.url}?date=${day}`, 30000)); }
    catch (err) { log(`    ${f.name} ${day}: okunamadı (${err.message})`); failedDays.add(day); continue; }
    failedDays.delete(day);
    for (const e of Array.isArray(list) ? list : []) {
      const p = e.paper ?? e, id = p.id ?? e.id;
      const title = (p.title ?? e.title ?? '').replace(/\s+/g, ' ').trim();
      if (!id || !title) continue;
      all.push({
        source: f.name, title,
        url: `https://huggingface.co/papers/${id}`,
        text: (p.summary ?? e.summary ?? '').replace(/\s+/g, ' ').trim(),
        date: new Date(Date.parse(day + 'T12:00:00+03:00')),          // listelendiği günün öğlesi
        image: /^https:\/\//.test(e.thumbnail ?? '') ? e.thumbnail : null,
      });
    }
  }
  return all;
}

let backfilled = false;
const failedDays = new Set();
const lastFetched = new Map();         // kaynak adı → son okuma zamanı (everyHours olan kaynaklar için)          // okunamayan HF günleri: sonraki taramada tekrar denenir
/* Kaynaklara bak, yeni haberleri listeye ekle. Geçen haftanın başından bugüne kadarki haberler alınır. */
export async function collect(now = new Date()) {
  const feeds = JSON.parse(readFileSync(config.feedsFile, 'utf8'));
  const since = lastWeek(now).since;
  // HF: ilk seferde geçen haftanın başından bugüne tüm günler, sonra sadece dün ve bugün (yeni eklenenler)
  const from = backfilled ? Math.max(since.getTime(), now.getTime() - 864e5) : since.getTime();
  const days = [];
  for (let t = from; dayTr(new Date(t)) <= dayTr(now); t += 864e5) days.push(dayTr(new Date(t)));
  for (const d of failedDays) if (d >= dayTr(since) && !days.includes(d)) days.unshift(d);   // önceki taramada okunamayanlar

  const published = db.prepare('SELECT 1 FROM news WHERE url = ?');
  const known = db.prepare('SELECT 1 FROM candidates WHERE url = ? OR tkey = ?');
  const ins = db.prepare(`INSERT OR IGNORE INTO candidates (url, tkey, section, source, title, text, image, date, fetch, added_at)
                          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  let added = 0;
  for (const f of feeds) {
    // Bazı kaynaklar (arXiv) seyrek okunmalı: everyHours dolmadıysa bu taramada atla
    if (f.everyHours && now - (lastFetched.get(f.name) ?? 0) < f.everyHours * 3600e3) continue;
    try {
      const all = f.kind === 'hf-daily' ? await fetchHfDaily(f, days) : parseFeed(await fetchText(f.url), f.name);
      lastFetched.set(f.name, now.getTime());
      const kw = f.keywords === false ? /./ : f.kind === 'hf-daily' ? ROBOTICS : f.type === 'turkey' ? TR_KEYWORDS : KEYWORDS;
      let n = 0;
      for (const x of all) {
        const date = x.date ?? now;
        if (date < since || date > now) continue;                  // geçen haftadan eski ya da gelecek tarihli
        if (!kw.test(x.title + ' ' + x.text)) continue;
        if (f.skipAnnounce?.includes(x.announce)) continue;       // arXiv: eski makalenin yeni sürümü, yeni makale değil
        if (x.announce) x.text = x.text.replace(/^arXiv:\S+\s+Announce Type:\s*[\w-]+\s*(Abstract:)?\s*/i, '');
        const tkey = norm(x.title);
        if (published.get(x.url) || known.get(x.url, tkey)) continue;  // zaten var: bir daha alma
        ins.run(x.url, tkey, ['research', 'turkey'].includes(f.type) ? f.type : 'industry', x.source, x.title, x.text || '', x.image || null,
          date.toISOString(), f.fetch === false ? 0 : 1, now.toISOString());
        n++;
      }
      if (n) log(`  ${f.name}: ${n} yeni haber`);
      added += n;
    } catch (err) { log(`  ${f.name}: okunamadı (${err.message})`); }
  }
  backfilled = true;
  return added;
}

/* ---------- 2) İşleme ---------- */
/* Sıradaki bekleyen haberi işler. Dönüş: 'none' (bekleyen yok) | 'done' | 'server' (VLM sorunu, sonra tekrar dene) */
export async function processNext() {
  const c = db.prepare(`SELECT * FROM candidates WHERE status = 'pending' ORDER BY date LIMIT 1`).get();
  if (!c) return 'none';
  const t0 = Date.now(), set = db.prepare(`UPDATE candidates SET status = ?, result = ?, error = ?, tries = ?, prompt = ?, processed_at = ? WHERE url = ?`);
  const item = { source: c.source, title: c.title, url: c.url, text: c.text, date: new Date(c.date), section: c.section };
  let image = c.image;
  try {
    if (config.fetchArticle && c.fetch) {
      try {
        const art = await fetchArticle(c.url);
        if (art.text.length > item.text.length) item.text = art.text;
        image = image || art.image;
      } catch { /* sayfa okunamazsa beslemedeki metinle devam */ }
    }
    const out = await processWithVlm(item);
    const when = new Date().toISOString();
    if (!out) { set.run('rejected', null, null, c.tries + 1, PROMPT_VERSION, when, c.url); log(`  – elendi: ${c.title}`); return 'done'; }
    set.run('ok', JSON.stringify({ ...out, image: image || null }), null, c.tries + 1, PROMPT_VERSION, when, c.url);
    log(`  ✓ ${c.title}  (${((Date.now() - t0) / 1000).toFixed(0)} sn)`);
    return 'done';
  } catch (err) {
    if (err.server) { log(`  ⏸ VLM sorunu: ${err.message}`); return 'server'; }      // haber bekleme listesinde kalır
    if (/VLM_URL|HTTP 401|HTTP 403|HTTP 404/.test(err.message)) { log(`  ⏸ ${err.message} — ayarları kontrol et (node vlm-test.js)`); return 'server'; }
    const tries = c.tries + 1;
    set.run(tries >= 3 ? 'error' : 'pending', null, err.message, tries, PROMPT_VERSION, new Date().toISOString(), c.url);
    log(`  ✗ ${c.title}: ${err.message}${tries >= 3 ? ' (3 denemede olmadı, atlandı)' : ` (deneme ${tries}/3)`}`);
    return 'done';
  }
}

/* Geçen haftanın kaç haberi hâlâ işlenmeyi bekliyor */
export function pendingForLastWeek(now = new Date()) {
  const { since, until } = lastWeek(now);
  return db.prepare(`SELECT COUNT(*) n FROM candidates WHERE status = 'pending' AND date >= ? AND date < ?`).get(since.toISOString(), until.toISOString()).n;
}

/* ---------- 3) Yayımlama ---------- */
/* Geçen haftanın hazır haberlerinden bu haftanın sayısını oluşturur. Dönüş: haber sayısı (0 = oluşturulmadı) */
export async function publish(now = new Date(), { force = false } = {}) {
  const wk = isoWeek(now), { since, until } = lastWeek(now);
  const exists = db.prepare('SELECT 1 FROM issues WHERE id = ?').get(wk.id);
  if (exists && !force) { log(`${wk.id} zaten yayımlandı.`); return 0; }

  const rows = db.prepare(`SELECT * FROM candidates WHERE status = 'ok' AND date >= ? AND date < ? ORDER BY date`)
    .all(since.toISOString(), until.toISOString());
  const ok = x => x.section !== 'turkey' || JSON.parse(x.result).turkey === true;   // Türkiye bölümü: model "Türkiye ile ilgili" demiş olmalı
  const pick = (sec, max) => { const r = rows.filter(x => x.section === sec && ok(x)); return max ? r.slice(0, max) : r; };
  const items = [...pick('research', config.maxResearch), ...pick('industry', config.maxIndustry), ...pick('turkey', config.maxTurkey)];
  log(`\nYayın: ${fmtTr(since)} – ${fmtTr(new Date(until - 1))} → ${items.length} hazır haber`);
  if (!items.length) { log('Hazır haber yok, sayı oluşturulmadı.'); return 0; }

  db.exec('BEGIN');
  try {
    if (exists) { db.prepare('DELETE FROM news WHERE issue_id = ?').run(wk.id); db.prepare('DELETE FROM issues WHERE id = ?').run(wk.id); }
    db.prepare('INSERT INTO issues VALUES (?, ?, ?)').run(wk.id, wk.number, now.toISOString());
    const ins = db.prepare('INSERT INTO news VALUES (?, ?, ?, ?, ?, ?, ?)');
    items.forEach((c, i) => {
      const r = JSON.parse(c.result);
      ins.run(`${wk.id}-${i + 1}`, wk.id, c.date.slice(0, 10), c.source, c.url, r.category,
        JSON.stringify({ section: c.section, title: r.title, summary: r.summary, points: r.points, body: r.body, terms: r.terms, image: r.image }));
    });
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
  log(`✓ Sayı ${wk.number} yayımlandı: ${items.length} haber.`);
  return items.length;
}

/* ---------- Durum ---------- */
export function status(now = new Date()) {
  const { since, until } = lastWeek(now);
  const q = db.prepare(`SELECT status, COUNT(*) n FROM candidates WHERE date >= ? AND date < ? GROUP BY status`);
  const count = (a, b) => Object.fromEntries(q.all(a.toISOString(), b.toISOString()).map(r => [r.status, r.n]));
  const fmt = c => `hazır ${c.ok ?? 0}, bekliyor ${c.pending ?? 0}, elendi ${c.rejected ?? 0}, hatalı ${c.error ?? 0}`;
  log(`Geçen hafta (${fmtTr(since)} – ${fmtTr(new Date(until - 1))}): ${fmt(count(since, until))}`);
  log(`Bu hafta (${fmtTr(until)} – bugün): ${fmt(count(until, new Date(until.getTime() + 7 * 864e5)))}`);
}

/* ---------- Elle çalıştırma ---------- */
if (process.argv[1]?.endsWith('weekly.js')) {
  const arg = process.argv.slice(2);
  if (arg.includes('--status')) { status(); process.exit(0); }
  if (arg.includes('--reprocess')) {
    const { since, until } = lastWeek();
    const n = db.prepare(`UPDATE candidates SET status = 'pending', tries = 0, error = NULL WHERE date >= ? AND date < ? AND status != 'pending'`)
      .run(since.toISOString(), until.toISOString()).changes;
    log(`${n} haber yeniden işlenecek. Şimdi: node weekly.js --force`);
    process.exit(0);
  }
  log('1) Kaynaklara bakılıyor…');
  log(`   ${await collect()} yeni haber eklendi.`);
  log('\n2) Bekleyen haberler işleniyor…');
  let r, stopped = false;
  while ((r = await processNext()) !== 'none') if (r === 'server') { stopped = true; break; }
  if (stopped) log('\nVLM şu an cevap vermiyor. İşlenen haberler kaydedildi; tekrar çalıştırınca kaldığı yerden devam eder.');
  log('');
  status();
  if (arg.includes('--force')) {
    if (stopped && pendingForLastWeek()) log('\nGeçen haftadan bekleyen haberler var, eksik sayı yayımlanmadı. VLM düzelince tekrar çalıştır.');
    else await publish(new Date(), { force: true });
  }
}
