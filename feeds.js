const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const decode = s => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) =>
    e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENT[e.toLowerCase()] ?? m));
export const stripHtml = s => decode(decode(s)
  .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<br\s*\/?>|<\/p>|<\/h\d>|<\/li>/gi, '\n')
  .replace(/<[^>]+>/g, ' '))
  .replace(/[ \t\f\v]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();

const tag = (xml, names) => {
  for (const n of names) {
    const m = xml.match(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i'));
    if (m) return m[1].trim();
  }
  return '';
};
const attr = (xml, tagName, a, where = '') => {
  const re = new RegExp(`<${tagName}\\b[^>]*${where}[^>]*>`, 'gi');
  for (const m of xml.matchAll(re)) { const v = m[0].match(new RegExp(`${a}=["']([^"']+)["']`, 'i')); if (v) return decode(v[1]); }
  return '';
};

export function parseFeed(xml, sourceName) {
  const blocks = [...xml.matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/gi)].map(m => m[0]);
  return blocks.map(b => {
    const link = stripHtml(tag(b, ['link'])) || attr(b, 'link', 'href', 'rel=["\']alternate') || attr(b, 'link', 'href');
    const dateRaw = stripHtml(tag(b, ['pubDate', 'published', 'updated', 'dc:date']));
    const date = new Date(dateRaw);
    const image = attr(b, 'media:content', 'url') || attr(b, 'media:thumbnail', 'url') || attr(b, 'enclosure', 'url', 'type=["\']image');
    return {
      source: sourceName,
      title: stripHtml(tag(b, ['title'])),
      url: link.trim(),
      date: isNaN(date) ? null : date,
      text: stripHtml(tag(b, ['content:encoded', 'content', 'description', 'summary'])).slice(0, 4000),
      image: safeImageUrl(image, link) ,
      announce: (stripHtml(tag(b, ['arxiv:announce_type'])) || (tag(b, ['description']).match(/Announce Type:\s*([\w-]+)/i)?.[1] ?? '')).toLowerCase(),
    };
  }).filter(x => x.title && /^https?:\/\//.test(x.url));
}

function decodeBytes(bytes, contentType) {
  const head = new TextDecoder('latin1').decode(bytes.slice(0, 2048));
  let cs = (contentType ?? '').match(/charset=["']?([\w-]+)/i)?.[1]
        ?? head.match(/<\?xml[^>]*encoding=["']([\w-]+)/i)?.[1]
        ?? head.match(/<meta[^>]*charset=["']?([\w-]+)/i)?.[1] ?? 'utf-8';
  try { return new TextDecoder(cs.toLowerCase()).decode(bytes); }
  catch { return new TextDecoder('utf-8').decode(bytes); }
}

export async function fetchText(url, timeoutMs = 20000, waits = [10, 30, 60]) {
  for (let attempt = 0; ; attempt++) {
    let r;
    try { r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': 'RobotikBulten/1.0 (+weekly digest)' } }); }
    catch (err) {
      const netWaits = [5, 15, 30];
      if (attempt < netWaits.length) { await new Promise(res => setTimeout(res, netWaits[attempt] * 1000)); continue; }
      const c = err.cause;
      throw new Error(err.name === 'TimeoutError' ? `${timeoutMs / 1000} sn içinde cevap gelmedi`
        : `bağlanılamadı${c?.code ? ' – ' + c.code : ''}${c?.message ? ': ' + c.message : ''}`);
    }
    if ((r.status === 429 || r.status === 503) && attempt < waits.length) {
      const wait = Math.max(Number(r.headers.get('retry-after')) || 0, waits[attempt]);
      console.log(`    (${new URL(url).host} meşgul, ${wait} sn bekleniyor…)`);
      await new Promise(res => setTimeout(res, wait * 1000));
      continue;
    }
    if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
    return decodeBytes(new Uint8Array(await r.arrayBuffer()), r.headers.get('content-type'));
  }
}

export async function fetchArticle(url) {
  try {
    const html = await fetchText(url, 15000);
    const main = html.match(/<article[\s\S]*?<\/article>/i)?.[0] ?? html.match(/<main[\s\S]*?<\/main>/i)?.[0] ?? html;
    const paras = [...main.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(m => stripHtml(m[1])).filter(p => p.length > 60);
    return { text: paras.join('\n').slice(0, 6000), image: ogImage(html, url) };
  } catch { return { text: '', image: null }; }
}

function ogImage(html, base) {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (!/(property|name)=["'](og:image(:secure_url)?|twitter:image)["']/i.test(tag)) continue;
    const c = tag.match(/content=["']([^"']+)["']/i)?.[1];
    const u = safeImageUrl(c, base);
    if (u) return u;
  }
  return null;
}

export function safeImageUrl(u, base) {
  if (!u) return null;
  try {
    const x = new URL(decode(u.trim()), base);
    return /^https?:$/.test(x.protocol) && x.href.length < 1000 ? x.href : null;
  } catch { return null; }
}
