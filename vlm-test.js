
import { config } from './config.js';
import { chat } from './vlm.js';

console.log('Adres :', config.vlmUrl || '(yok)');
console.log('Model :', config.vlmModel || '(belirtilmedi)');
console.log('Anahtar:', config.vlmKey ? 'var (' + config.vlmKey.length + ' karakter)' : 'YOK');
console.log('\nSoruluyor…');
const t0 = Date.now();
try {
  const out = await chat([{ role: 'user', content: 'Sadece "merhaba, çalışıyorum" yaz.' }], { maxTokens: 50 });
  console.log(`\n✓ Cevap (${((Date.now() - t0) / 1000).toFixed(1)} sn):`, out);
} catch (err) {
  console.error('\n✗ Hata:', err.message);
  process.exitCode = 1;
}
