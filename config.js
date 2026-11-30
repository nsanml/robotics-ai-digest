/* Ayarlar: proje klasöründeki .env dosyasından okunur. */
import { readFileSync, existsSync } from 'node:fs';

if (existsSync('.env')) {
  for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const env = (k, d = '') => process.env[k] || d;

/* Sana verilen adres "…/v1/chat/completions" da olabilir, sadece "…/v1" ya da "https://sunucu" da.
   Hepsini tam chat/completions adresine çeviriyoruz. */
function chatUrl(u) {
  u = u.trim().replace(/\/+$/, '');
  if (!u || /chat\/completions$/.test(u)) return u;
  return /\/v\d+$/.test(u) ? u + '/chat/completions' : u + '/v1/chat/completions';
}

export const config = {
  vlmUrl: chatUrl(env('VLM_URL')),
  vlmKey: env('VLM_API_KEY'),
  vlmModel: env('VLM_MODEL'),
  vlmTimeoutMs: Number(env('VLM_TIMEOUT_MS', '600000')),   // 10 dk: model haber başına birkaç dakika düşünebiliyor
  chatTimeoutMs: Number(env('CHAT_TIMEOUT_MS', '120000')),   // asistan cevabı için en fazla bekleme (2 dk)
  maxResearch: Number(env('MAX_RESEARCH', '0')),   // "Araştırmalar" bölümünde en fazla (0 = sınır yok)
  maxIndustry: Number(env('MAX_INDUSTRY', '0')),   // "Sektörden gelişmeler" bölümünde en fazla (0 = sınır yok)
  maxTurkey: Number(env('MAX_TURKEY', '0')),       // "Türkiye'den" bölümünde en fazla (0 = sınır yok)
  concurrency: Math.max(1, Number(env('VLM_CONCURRENCY', '1'))),   // VLM'e aynı anda kaç haber gönderilsin
  // Arka plan işçisi (toplama + işleme + Pazartesi yayını). AUTO_PUBLISH=0 yaparsan kapanır.
  autoPublish: env('AUTO_PUBLISH', '1') === '1',
  publishTime: env('PUBLISH_TIME', '08:30'),
  collectEveryMin: Math.max(5, Number(env('COLLECT_EVERY_MIN', '60'))),   // kaynaklara kaç dakikada bir bakılsın
  get publishMinute() { const [h, m] = this.publishTime.split(':').map(Number); return h * 60 + (m || 0); },
  fetchArticle: env('FETCH_ARTICLE', '1') === '1',
  feedsFile: env('FEEDS_FILE', 'feeds.json'),
};

// Şirket içi sunucunun sertifikası kendinden imzalıysa (sadece gerekirse ve bilerek açın)
if (env('VLM_INSECURE_TLS') === '1') {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  console.warn('[uyarı] TLS sertifika doğrulaması KAPALI (VLM_INSECURE_TLS=1). Sadece güvendiğiniz iç ağda kullanın.');
}
