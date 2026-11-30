import { appendFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { config } from './config.js';

export const CATEGORIES = ['vla', 'nav', 'humanoid', 'perception', 'edge'];

const SYSTEM = `Sen, otonom hastane teslimat robotları geliştiren bir mühendislik ekibinin haftalık teknik bülteninin editörüsün.
Ekip; otonom navigasyon, algılama (kamera, LiDAR, YOLO), görüntü-dil modelleri (VLM/VLA), manipülasyon, world model ve sim-to-real konularıyla çalışıyor.
Sana bir araştırma makalesinin ya da robotik haberinin kaynak metni verilecek. SADECE geçerli bir JSON nesnesi döndür, başka hiçbir şey yazma.

Şema:
{
  "relevant": true,
  "category": "vla | nav | humanoid | perception | edge",
  "title":   { "tr": "...", "en": "..." },
  "summary": { "tr": "1-2 kısa cümle", "en": "1-2 short sentences" },
  "points_tr": ["Türkçe madde 1", "Türkçe madde 2", "Türkçe madde 3"],
  "points_en": ["English point 1", "English point 2", "English point 3"],
  "body_tr": ["Türkçe paragraf", "..."],
  "body_en": ["English paragraph", "..."],
  "terms":   { "anahtar": { "tr": ["Terim adı", "1-2 cümlelik açıklama"], "en": ["Term", "1-2 sentence explanation"] } }
}

Alanlar:
- title: Kısa ve teknik. Makaleyse "YöntemAdı – ne yaptığı" biçiminde (örn. "ActionUNet – VLA modellerinde dayanıklılık").
- summary: Kartta görünen kısa özet. 1-2 sade cümle: ne yapılmış ve ne işe yarıyor. Sayı, yüzde, model adı ve benchmark adı YAZMA.
- points_tr ve points_en AYRI alanlardır; ikisini de doldur (aynı 3 madde, iki dilde). body_tr ve body_en de öyle.
- points: Haber açılınca görünen 3 madde. Her biri tek cümle: ne öneriliyor, nasıl çalışıyor, sonuç ne.
  Sayıları sıralama; en fazla bir maddede tek bir ana sonuç sayısı olabilir.
- body: 2-4 paragraf ayrıntılı anlatım. Yöntemi anlaşılır şekilde açıkla. Maddeleri aynen tekrar etme.
- category: vla = görüntü-dil-eylem modelleri ve manipülasyon; nav = navigasyon, haritalama, mobil robotlar;
  humanoid = insansı/bacaklı robotlar; perception = algılama, görüntü işleme, sensörler; edge = uçta/gömülü yapay zekâ, donanım.

Kurallar:
- Şu durumlarda sadece {"relevant": false} döndür:
  robotikle ilgisi yoksa (robotiğe uygulanabilecek bir yapay zekâ yöntemi ya da fikri içermeyen saf yapay zekâ haberleri dahil);
  ya da teknik içeriği olmayan bir iş, finans, yatırım, yönetici değişikliği, ödül, etkinlik duyurusu veya podcast/röportaj tanıtımıysa.
- Robotik alanındaki her türlü teknik gelişme ilgilidir; sadece ekibin konularıyla sınırlı değildir.
  Yapay zekâ haberi, robotlarda kullanılabilecek bir yöntem veya fikir içeriyorsa ilgilidir.
- Teknik terimler (terms):
  * ÖNCELİK KISALTMALARDA: points ve body içinde geçen HER kısaltma (örn. VLA, VLM, WAM, SLAM, LiDAR, MPC, RL, MLP, OOD)
    mutlaka terms içinde olsun. Terim adında açılımını yaz (örn. "WAM (World-Action Model)"), açıklamada ne işe yaradığını anlat.
    Makaleye özgü yöntem adları (örn. MoOP, EmboEagle) kısaltma sayılmaz, onları işaretleme.
  * Kısaltmalardan sonra, okuyucunun bilmeyebileceği 1-3 kavram daha ekleyebilirsin (örn. flow matching, zero-shot).
  * Açıklamalar 1-2 cümle, teknik olmayan birinin anlayacağı sadelikte olsun.
- points ve body içinde her terimin İLK geçtiği yeri [[anahtar|metindeki hali]] şeklinde işaretle.
  Bir kısaltma hem points hem body içinde geçiyorsa ikisinde de ilk geçtiği yeri işaretle.
  anahtar küçük harf İngilizce, sadece a-z, 0-9 ve tire (örn. "wam", "vla", "flow-matching"). Aynı anahtarı terms içinde de kullan.
  "metindeki hali", cümlede geçtiği şekliyle yazılır (Türkçe metinde Türkçe, İngilizce metinde İngilizce).
  title ve summary içinde işaretleme yapma.
- Metin içinde alıntı gerekirse düz çift tırnak (") KULLANMA; tek tırnak (') ya da “ ” kullan. Çıktı geçerli JSON olmalı.
- Kaynakta olmayan bilgi, sayı veya iddia EKLEME.
- Türkçe doğal ve akıcı olsun. Yerleşik karşılıkları kullan: end-to-end = uçtan uca, open-loop = açık döngü,
  closed-loop = kapalı döngü, fine-tuning = ince ayar, inference = çıkarım, benchmark = karşılaştırma testi.
- Yüzde ve sayıları kaynaktaki gibi tam yaz (örn. "%50", "1,37 kat"). Yerleşik İngilizce teknik terimleri (VLA, world model, sim-to-real) çevirmeden kullanabilirsin.`;

export async function chat(messages, { maxTokens = 3500, timeoutMs = config.vlmTimeoutMs, temperature = 0.2 } = {}) {
  if (!config.vlmUrl) throw new Error('.env dosyasında VLM_URL yok');
  const body = { messages, temperature, max_tokens: maxTokens };
  if (config.vlmModel) body.model = config.vlmModel;

  let r;
  try {
    r = await fetch(config.vlmUrl, {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'Content-Type': 'application/json', ...(config.vlmKey ? { Authorization: `Bearer ${config.vlmKey}` } : {}) },
      body: JSON.stringify(body),
    });
  } catch (err) {
    if (err.name === 'TimeoutError') { const e = new Error(`VLM ${Math.round(timeoutMs / 1000)} sn içinde cevap vermedi`); e.timeout = e.server = true; throw e; }
    const e = new Error(`VLM'e bağlanılamadı (${err.cause?.code || err.name}: ${err.cause?.message || err.message})`);
    e.server = true; throw e;
  }
  const raw = await r.text();
  if (!r.ok) {
    const short = raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
    const e = new Error(`VLM HTTP ${r.status}${short ? ': ' + short : ''}`);
    if (r.status >= 500 || r.status === 429) e.server = true;
    throw e;
  }
  let j;
  try { j = JSON.parse(raw); } catch { throw new Error('VLM cevabı JSON değil: ' + raw.slice(0, 200)); }

  const msg = j.choices?.[0]?.message ?? j.message ?? {};
  let content = msg.content ?? j.output_text ?? j.response ?? '';
  if (Array.isArray(content)) content = content.map(c => c.text ?? '').join('');
  content = String(content).replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  if (!content) throw new Error('VLM boş cevap döndü: ' + raw.slice(0, 300));
  return content;
}

export function extractJson(text) {
  const s = String(text).replace(/```(?:json)?/gi, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('cevapta JSON yok');
  const raw = s.slice(a, b + 1);
  try { return JSON.parse(raw); }
  catch (err) {
    try { return JSON.parse(repairJson(raw)); }      
    catch { throw err; }
  }
}

export function repairJson(t) {
  let out = '', inStr = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (!inStr) { if (ch === '"') inStr = true; out += ch; continue; }
    if (ch === '\\') { out += ch + (t[i + 1] ?? ''); i++; continue; }
    if (ch === '\n') { out += '\\n'; continue; }
    if (ch === '\r') continue;
    if (ch === '\t') { out += ' '; continue; }
    if (ch === '"') {
      let j = i + 1; while (j < t.length && ' \t\r\n'.includes(t[j])) j++;
      if (j >= t.length || ',}]:'.includes(t[j])) { inStr = false; out += ch; }
      else out += '\\"';
      continue;
    }
    out += ch;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

const str = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const MARK_RE = /\[\[([^\]|]+)\|([^\]]+)\]\]/g;
const TR_MAP = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
export const normKey = k => String(k).toLocaleLowerCase('tr').replace(/[çğıöşüâîû]/g, c => TR_MAP[c])
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const stripMarks = t => t.replace(MARK_RE, (m, k, label) => label);
const looksTurkish = arr => /[çğıöşüÇĞİÖŞÜ]|\b(ve|bir|ile|için|olarak)\b/.test(arr.join(' '));

const list = (v, n) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\n+/) : [])
  .map(p => str(typeof p === 'string' ? p.replace(/^\s*(?:[-*•]|\d{1,2}[.)])\s+/, '') : null, 2000)).filter(Boolean).slice(0, n);

function bilingualList(o, names, n) {
  for (const name of names) {
    const flat = { tr: list(o[name + '_tr'], n), en: list(o[name + '_en'], n) };
    if (flat.tr.length || flat.en.length) return flat;
    const v = o[name];
    if (v == null) continue;
    if (Array.isArray(v) && v.some(x => x && typeof x === 'object')) return { tr: list(v.map(x => x?.tr), n), en: list(v.map(x => x?.en), n) };
    if (Array.isArray(v) || typeof v === 'string') {                       
      const l = list(v, n);
      return looksTurkish(l) ? { tr: l, en: [] } : { tr: [], en: l };
    }
    if (typeof v === 'object') return { tr: list(v.tr, n), en: list(v.en, n) };
  }
  return { tr: [], en: [] };
}

export function validate(o) {
  if (!o || typeof o !== 'object') throw new Error('JSON nesnesi değil');
  if (o.relevant === false) return null;                                  
  const category = String(o.category ?? '').trim().toLowerCase();
  if (!CATEGORIES.includes(category)) throw new Error('geçersiz kategori: ' + o.category);
  const both = (v, max) => { const tr = str(v?.tr, max), en = str(v?.en, max); if (!tr || !en) throw new Error('tr/en eksik'); return { tr: stripMarks(tr), en: stripMarks(en) }; };
  const opt = (v, max) => ({ tr: str(v?.tr, max) ?? '', en: str(v?.en, max) ?? '' });

  const title = both(o.title, 200), summary = both(o.summary, 600);
  const body = bilingualList(o, ['body', 'paragraphs'], 4);
  const points = bilingualList(o, ['points', 'bullets', 'key_points', 'keyPoints', 'maddeler'], 3);

  const sentences = arr => stripMarks(arr.join(' ')).split(/(?<=[.!?])\s+/).map(x => x.trim()).filter(x => x.length > 15).slice(0, 3);
  for (const l of ['tr', 'en']) if (!points[l].length && body[l].length) points[l] = sentences(body[l]);
  if (!points.tr.length && !points.en.length) throw new Error('maddeler (points) eksik');

  const terms = {};
  const pair = x => (Array.isArray(x) && str(x[0], 80) && str(x[1], 500) ? [x[0].trim(), x[1].trim()]
    : x && typeof x === 'object' && str(x.name ?? x.term, 80) && str(x.desc ?? x.explanation, 500) ? [(x.name ?? x.term).trim(), (x.desc ?? x.explanation).trim()] : null);
  for (const [k, v] of Object.entries(o.terms ?? {})) {
    const key = normKey(k), tr = pair(v?.tr), en = pair(v?.en);
    if (key && tr && en) terms[key] = { tr, en };
  }

  const fix = p => p.replace(MARK_RE, (m, k, label) => { const key = normKey(k); return terms[key] ? `[[${key}|${label}]]` : label; });
  for (const l of ['tr', 'en']) { points[l] = points[l].map(fix); body[l] = body[l].map(fix); }
  autoMark(points, body, terms);
  const turkey = o.turkey === true || o.turkey === 'true' ? true : o.turkey === false || o.turkey === 'false' ? false : undefined;
  return { category, title, summary, points, body, terms, turkey };
}

const reEsc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function markOnce(text, re, key) {
  let done = false;
  const out = text.split(/(\[\[[^\]]+\]\])/).map(seg => {
    if (done || seg.startsWith('[[')) return seg;
    return seg.replace(re, (m, pre, word) => { done = true; return `${pre}[[${key}|${word}]]`; });
  }).join('');
  return done ? out : null;
}
export function autoMark(points, body, terms) {
  for (const l of ['tr', 'en']) {
    for (const [key, t] of Object.entries(terms)) {
      const arrs = [points[l], body[l]];
      if (arrs.flat().some(p => p.includes(`[[${key}|`))) continue;        
      const names = [...new Set([t[l][0], ...t[l][0].split(/\s*[()]\s*/)].map(x => x.trim()).filter(x => x.length >= 2))];
      search: for (const name of names) {
        const re = new RegExp(`(^|[^\\p{L}\\p{N}])(${reEsc(name)})(?![\\p{L}\\p{N}])`, 'iu');
        for (const arr of arrs) for (let i = 0; i < arr.length; i++) {
          const r = markOnce(arr[i], re, key);
          if (r) { arr[i] = r; break search; }
        }
      }
    }
  }
}

async function fillMissingEnglish(r) {
  const need = {};
  if (!r.points.en.length && r.points.tr.length) need.points = r.points.tr.map(stripMarks);
  if (!r.body.en.length && r.body.tr.length) need.body = r.body.tr.map(stripMarks);
  if (!r.points.tr.length && r.points.en.length) need.points_tr = r.points.en.map(stripMarks);
  if (!Object.keys(need).length) return r;
  try {
    const out = await chat([
      { role: 'system', content: 'Verilen JSON\'daki metinleri çevir. "points" ve "body" İngilizceye, "points_tr" Türkçeye. Aynı anahtarlarla, aynı sayıda öğe içeren SADECE JSON döndür.' },
      { role: 'user', content: JSON.stringify(need) },
    ], { maxTokens: 2000 });
    const j = extractJson(out);
    if (need.points) r.points.en = list(j.points, 4);
    if (need.body) r.body.en = list(j.body, 4);
    if (need.points_tr) r.points.tr = list(j.points_tr, 4);
  } catch { }
  for (const [a, b] of [['tr', 'en'], ['en', 'tr']]) {
    if (!r.points[a].length) r.points[a] = r.points[b].map(stripMarks);
    if (!r.body[a].length) r.body[a] = r.body[b].map(stripMarks);
  }
  return r;
}

export const PROMPT_VERSION = createHash('sha1').update(SYSTEM).digest('hex').slice(0, 8);

export async function processWithVlm(item) {
  const turkey = item.section === 'turkey' ? `\nBÖLÜM: TÜRKİYE'DEN — ÖZEL KURAL: Bu haber Türk bir kaynaktan geliyor. SADECE Türkiye ile doğrudan ilgiliyse
(Türk şirketi, üniversitesi, araştırma kurumu, TÜBİTAK/TEKNOFEST gibi kurumlar ya da Türkiye'de kurulan bir robotik/yapay zekâ uygulaması)
ve teknik içerik taşıyorsa ilgili say. Yabancı bir gelişmenin Türkçe anlatımıysa (örn. Samsung, Tesla, Çinli bir şirketin robotu), siyasi açıklama, tören, yatırım ya da ödül haberiyse {"relevant": false} döndür.
İlgili sayarsan JSON'a ayrıca "turkey": true ekle. Haberdeki ana kurum/şirket Türk değilse "turkey": false yaz.\n` : '';
  const src = `${turkey}Kaynak: ${item.source}\nBaşlık: ${item.title}\nTarih: ${item.date ? item.date.toISOString().slice(0, 10) : '-'}\nURL: ${item.url}\n\nMetin:\n${item.text || '(metin yok, sadece başlık)'}`;
  const messages = [{ role: 'system', content: SYSTEM }, { role: 'user', content: src }];
  let lastErr, lastRaw = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    let out;
    try { out = await chat(messages); }
    catch (err) {
      if (!err.timeout || attempt === 2) throw err;                
      lastErr = err; await new Promise(r => setTimeout(r, 30000)); continue;
    }
    lastRaw = out;
    try {
      const r = validate(extractJson(out));
      if (r && item.section === 'turkey' && r.turkey !== true) return null;    
      return r ? await fillMissingEnglish(r) : null;
    }
    catch (err) {
      lastErr = err;
      messages.push({ role: 'assistant', content: out },
        { role: 'user', content: `Çıktın geçersiz (${err.message}). Sadece şemaya uyan JSON döndür.` });
    }
  }
  try {
    mkdirSync('data', { recursive: true });
    appendFileSync('data/vlm-hatalar.log', `\n===== ${new Date().toISOString()} | ${item.title}\nHata: ${lastErr.message}\n${lastRaw}\n`);
  } catch {}
  throw lastErr;
}
