// SPDX-License-Identifier: AGPL-3.0-only
const LANGS = new Set(['en','zh','zh-CN','zh-TW','fr','de','es','pt','ja','ko','ru','ar','fa','hi','it','nl','sv','bg','cs','el','hr','hu','pl','uk','ro','tr','th','vi','sw']);
const tag = value => value === 'zh' ? 'zh-CN' : value;
export function splitText(text, maxBytes = 480) {
  const chunks = []; let chunk = '';
  for (const char of text) {
    if (Buffer.byteLength(chunk + char, 'utf8') > maxBytes) { chunks.push(chunk); chunk = ''; }
    chunk += char;
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}
export function createTranslator({ fetchJson, now = Date.now }) {
  const cache = new Map(), pending = new Map();
  let busy = false, cooldown = 0;
  return async ({ text, source = 'en', target = 'zh' }) => {
    if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text, 'utf8') > 2000 || !LANGS.has(source) || !LANGS.has(target)) throw Object.assign(new Error('Invalid translation request'), { status: 400 });
    source = tag(source); target = tag(target);
    if (source === target) return { text, provider: 'original' };
    const key = JSON.stringify([source, target, text]);
    if (cache.has(key)) return cache.get(key);
    if (pending.has(key)) return pending.get(key);
    if (busy || now() < cooldown) throw Object.assign(new Error('Translation is busy or its quota is exhausted'), { status: 429 });
    busy = true;
    const operation = (async () => {
      const lines = [];
      for (const line of text.split('\n')) {
        const parts = [];
        for (const chunk of splitText(line)) {
          const url = new URL('https://api.mymemory.translated.net/get');
          url.search = new URLSearchParams({ q: chunk, langpair: source + '|' + target, mt: '1' });
          const data = await fetchJson(url.href);
          if (data.quotaFinished || Number(data.responseStatus) === 429) { cooldown = now() + 3600_000; throw Object.assign(new Error('Translation quota exhausted'), { status: 429 }); }
          if (Number(data.responseStatus) !== 200) throw new Error('Translation provider unavailable');
          const machine = data.matches?.find(match => Number(match.id) === 0 && typeof match.translation === 'string');
          const translated = machine?.translation || data.responseData?.translatedText;
          if (typeof translated !== 'string' || !translated.trim()) throw new Error('Translation provider returned no text');
          parts.push(translated);
        }
        lines.push(parts.join(''));
      }
      const result = { text: lines.join('\n'), provider: 'MyMemory', source, target };
      cache.set(key, result); if (cache.size > 500) cache.delete(cache.keys().next().value);
      return result;
    })().catch(error=>{if(error.status===429 && now()>=cooldown)cooldown=now()+60_000;throw error;}).finally(() => { busy = false; pending.delete(key); });
    pending.set(key, operation);
    return operation;
  };
}
