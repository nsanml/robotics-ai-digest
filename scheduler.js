/* Arka plan işçisi: sunucu açık olduğu sürece çalışır.
   - Toplayıcı:  her COLLECT_EVERY_MIN dakikada bir (varsayılan 60) kaynaklara bakar, yeni haberleri listeye ekler.
   - İşleyici:   listede bekleyen haber varsa tek tek VLM'e gönderir. VLM çökerse 5 → 15 → 30 dk bekleyip kaldığı yerden devam eder.
   - Yayıncı:    Pazartesi PUBLISH_TIME'da (varsayılan 08:30) geçen haftanın hazır haberleriyle sayıyı oluşturur.
                 Geçen haftadan hâlâ işlenmeyi bekleyen varsa en fazla 2 saat bekler, sonra hazır olanlarla yayımlar.
                 Sunucu o saatte kapalıysa, o hafta ilk açıldığında yayımlar. Sayı bir kez oluşur, bir daha oluşmaz. */
import { db } from './db.js';
import { config } from './config.js';
import { collect, processNext, publish, pendingForLastWeek, isoWeek } from './weekly.js';

const TR = 3 * 3600e3, MIN = 60e3;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const stamp = () => new Date(Date.now() + TR).toISOString().slice(5, 16).replace('T', ' ');
const say = msg => console.log(`[${stamp()}] ${msg}`);

let vlmDown = false;       
let collecting = false;

function minutesSincePublishTime(now = new Date()) {
  const l = new Date(now.getTime() + TR);
  const sinceMonday = ((l.getUTCDay() + 6) % 7) * 1440 + l.getUTCHours() * 60 + l.getUTCMinutes();
  return sinceMonday - config.publishMinute;
}

async function collectLoop() {
  for (;;) {
    if (!collecting) {
      collecting = true;
      try { const n = await collect(); if (n) say(`Toplayıcı: ${n} yeni haber eklendi.`); }
      catch (err) { say(`Toplayıcı hatası: ${err.message}`); }
      finally { collecting = false; }
    }
    await sleep(config.collectEveryMin * MIN);
  }
}

async function processLoop() {
  let backoff = 0;
  const waits = [5, 15, 30];                    
  for (;;) {
    let r;
    try { r = await processNext(); }
    catch (err) { say(`İşleyici hatası: ${err.message}`); r = 'server'; }
    if (r === 'done') { vlmDown = false; backoff = 0; continue; }
    if (r === 'none') { vlmDown = false; await sleep(2 * MIN); continue; }   
    vlmDown = true;
    const w = waits[Math.min(backoff++, waits.length - 1)];
    say(`İşleyici: VLM çalışmıyor, ${w} dk sonra kaldığı yerden devam edecek.`);
    await sleep(w * MIN);
  }
}

async function publishLoop() {
  let waitingLogged = false;
  for (;;) {
    try {
      const m = minutesSincePublishTime(), wk = isoWeek();
      const exists = db.prepare('SELECT 1 FROM issues WHERE id = ?').get(wk.id);
      if (m >= 0 && !exists) {
        const pending = pendingForLastWeek();
        if (pending && m < 120) {                                 
          if (!waitingLogged) { say(`Yayıncı: geçen haftadan ${pending} haber hâlâ işleniyor, bekleniyor (en fazla 2 saat).`); waitingLogged = true; }
        } else {
          if (pending) say(`Yayıncı: ${pending} haber yetişmedi${vlmDown ? ' (VLM çalışmıyor)' : ''}, hazır olanlarla yayımlanıyor.`);
          const n = await publish();
          if (n) waitingLogged = false;
          else { say('Yayıncı: hazır haber yok, 1 saat sonra tekrar denenecek.'); await sleep(60 * MIN); }
        }
      }
    } catch (err) { say(`Yayıncı hatası: ${err.message}`); }
    await sleep(MIN);
  }
}

export function startScheduler() {
  say(`Arka plan işçisi açık: ${config.collectEveryMin} dk'da bir yeni haberlere bakılıyor, yayın her Pazartesi ${config.publishTime} (Türkiye saati).`);
  collectLoop(); processLoop(); publishLoop();
}
