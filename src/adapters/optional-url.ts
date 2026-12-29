const MAX_BYTES = 500_000;
const MAX_REDIRECTS = 2;
const TIMEOUT_MS = 5000;
const MAX_TEXT = 2000;

const BLOCKED_SUFFIXES = [
  'localhost', 'local', 'localdomain', 'internal', 'intranet', 'lan', 'home',
  'corp', 'private', 'test', 'invalid', 'onion', 'arpa', 'alt', 'example',
  'nip.io', 'sslip.io', 'xip.io', 'lvh.me', 'localtest.me', 'localhost.localdomain',
  'metadata.google.internal', 'home.arpa', 'in-addr.arpa', 'ip6.arpa',
];

function parseIPv4(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map(p => /^\d{1,3}$/.test(p) ? Number(p) : NaN);
  return nums.every(n => Number.isInteger(n) && n >= 0 && n <= 255) ? nums : null;
}

function publicIPv4(ip: string): boolean {
  const p = parseIPv4(ip);
  if (!p) return false;
  const [a, b, c] = p;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // carrier-grade NAT
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 192 && b === 88 && c === 99) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

function parseIPv6(input: string): number[] | null {
  let ip = input.toLowerCase();
  if (ip.includes('%')) return null;
  if (ip.includes('.')) {
    const last = ip.lastIndexOf(':');
    const v4 = parseIPv4(ip.slice(last + 1));
    if (last < 0 || !v4) return null;
    ip = ip.slice(0, last + 1) + ((v4[0] << 8) | v4[1]).toString(16) + ':' + ((v4[2] << 8) | v4[3]).toString(16);
  }
  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if ([...left, ...right].some(x => !/^[0-9a-f]{1,4}$/.test(x))) return null;
  if (halves.length === 1) {
    return left.length === 8 ? left.map(x => parseInt(x, 16)) : null;
  }
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left.map(x => parseInt(x, 16)), ...Array(missing).fill(0), ...right.map(x => parseInt(x, 16))];
}

function publicIPv6(ip: string): boolean {
  const p = parseIPv6(ip);
  if (!p) return false;
  // Only global unicast 2000::/3 is accepted; this excludes loopback, unique-local,
  // link-local, multicast, unspecified and IPv4-mapped addresses.
  if ((p[0] & 0xe000) !== 0x2000) return false;
  if (p[0] === 0x2001 && p[1] < 0x0200) return false; // special-purpose and Teredo
  if (p[0] === 0x2001 && p[1] === 0x0db8) return false; // documentation
  if (p[0] === 0x2002) return false; // 6to4
  if (p[0] === 0x3fff && (p[1] & 0xf000) === 0) return false; // documentation
  return true;
}

function validateUrl(input: string): URL {
  if (typeof input !== 'string' || !input || input.length > 2048) throw new Error('Invalid website URL.');
  if (/[\u0000-\u0020\u007f\\]/.test(input)) throw new Error('Invalid characters in website URL.');
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error('Invalid website URL.');
  }
  if (url.protocol !== 'https:') throw new Error('Only HTTPS website URLs are allowed.');
  const authority = /^https:\/\/([^/?#]*)/i.exec(input)?.[1];
  if (authority === undefined) throw new Error('Invalid website URL.');
  if (url.username || url.password || authority.includes('@')) {
    throw new Error('Website URLs containing credentials are not allowed.');
  }
  if (url.port && url.port !== '443') throw new Error('Only the standard HTTPS port is allowed.');

  let host = url.hostname.toLowerCase();
  if (host.startsWith('[') || host.endsWith(']') || host.includes(':') || parseIPv4(host.replace(/\.$/, ''))) {
    throw new Error('IP address website URLs are not allowed.');
  }
  if (host.endsWith('.')) throw new Error('Website hostnames with a trailing dot are not allowed.');
  host = host.replace(/\.+$/, '');
  const labels = host.split('.');
  if (labels.length < 2 || host.length > 253 ||
      labels.some(l => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) {
    throw new Error('A public website hostname is required.');
  }
  if (BLOCKED_SUFFIXES.some(s => host === s || host.endsWith('.' + s)) ||
      labels.some(l => l === 'localhost')) {
    throw new Error('Local or private website hostnames are not allowed.');
  }
  const tld = labels[labels.length - 1];
  if (!/^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(tld)) {
    throw new Error('A public website hostname is required.');
  }
  url.hash = '';
  return url;
}

function cancel(response: Response | undefined): void {
  try {
    void response?.body?.cancel().catch(() => {});
  } catch {
    // The response may already be closed.
  }
}

async function readLimited(response: Response, limit: number): Promise<Uint8Array> {
  const declared = response.headers.get('content-length');
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > limit) {
    cancel(response);
    throw new Error(`Website response exceeds ${limit} bytes.`);
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        void reader.cancel().catch(() => {});
        throw new Error(`Website response exceeds ${limit} bytes.`);
      }
      chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch { /* ignore */ }
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function checkDns(host: string, signal: AbortSignal): Promise<void> {
  const results = await Promise.all((['A', 'AAAA'] as const).map(async type => {
    const dnsUrl = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`;
    const response = await fetch(dnsUrl, {
      method: 'GET',
      headers: { Accept: 'application/dns-json' },
      redirect: 'manual',
      signal,
    });
    if (!response.ok) {
      cancel(response);
      throw new Error('Could not verify the website DNS addresses.');
    }
    const bytes = await readLimited(response, 65536);
    const data = JSON.parse(new TextDecoder().decode(bytes));
    if (data.Status !== 0) throw new Error('Could not resolve the website hostname.');
    const answers: Array<{ type: number; data: string }> = Array.isArray(data.Answer) ? data.Answer : [];
    const addresses: string[] = [];
    for (const answer of answers) {
      if (answer.type === 1) {
        if (!publicIPv4(answer.data)) throw new Error('Website hostname resolves to a non-public IP address.');
        addresses.push(answer.data);
      } else if (answer.type === 28) {
        if (!publicIPv6(answer.data)) throw new Error('Website hostname resolves to a non-public IP address.');
        addresses.push(answer.data);
      } else if (answer.type === 5) {
        const alias = String(answer.data).toLowerCase().replace(/\.$/, '');
        if (!alias.includes('.') || BLOCKED_SUFFIXES.some(s => alias === s || alias.endsWith('.' + s))) {
          throw new Error('Website hostname resolves to a private hostname.');
        }
      }
    }
    return addresses;
  }));
  if (!results.some(r => r.length)) throw new Error('Could not resolve the website hostname.');
}

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  copy: '©', reg: '®', trade: '™', pound: '£', euro: '€',
  ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', bull: '•', middot: '·',
  ensp: ' ', emsp: ' ', thinsp: ' ', laquo: '«', raquo: '»',
  times: '×', divide: '÷', deg: '°', plusmn: '±', frac12: '½',
  larr: '←', rarr: '→', uarr: '↑', darr: '↓',
  eacute: 'é', egrave: 'è', agrave: 'à', aacute: 'á', ccedil: 'ç',
  ouml: 'ö', uuml: 'ü', auml: 'ä', sect: '§', para: '¶',
  shy: '', zwnj: '', zwj: '', check: '✓',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);?/gi, (whole, entity: string) => {
    if (entity[0] === '#') {
      const code = entity[1].toLowerCase() === 'x'
        ? parseInt(entity.slice(2), 16)
        : parseInt(entity.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return ' ';
      return String.fromCodePoint(code);
    }
    const key = entity.toLowerCase();
    return Object.prototype.hasOwnProperty.call(ENTITIES, key) ? ENTITIES[key] : whole;
  });
}

function cleanText(text: string): string {
  return decodeEntities(text)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractText(html: string): { text: string; title: string } {
  // Tokenise once so that tag-like text inside removed elements is not reintroduced.
  const removed = new Set(['script', 'style', 'noscript', 'template', 'svg', 'math', 'iframe', 'object', 'canvas', 'head']);
  let title = '';
  let output = '';
  let i = 0;
  // ASCII-only lowercasing preserves string offsets for Unicode text.
  const lower = html.replace(/[A-Z]+/g, s => s.toLowerCase());

  while (i < html.length) {
    const start = html.indexOf('<', i);
    if (start < 0) {
      output += html.slice(i);
      break;
    }
    output += html.slice(i, start);
    if (html.startsWith('<!--', start)) {
      const end = html.indexOf('-->', start + 4);
      i = end < 0 ? html.length : end + 3;
      output += ' ';
      continue;
    }
    const next = html[start + 1] ?? '';
    if (!/[a-z!/?]/i.test(next)) {
      output += '<';
      i = start + 1;
      continue;
    }

    // Find the end of the tag, respecting quoted attributes.
    let end = start + 1;
    let quote = '';
    for (; end < html.length; end++) {
      const ch = html[end];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
    }
    if (end >= html.length) break;
    const tag = html.slice(start + 1, end);
    const m = /^\/?\s*([a-z][a-z0-9:-]*)/i.exec(tag);
    const name = m?.[1].toLowerCase() ?? '';
    const closing = tag.startsWith('/');
    i = end + 1;

    if (!closing && (removed.has(name) || name === 'title')) {
      // Locate the matching closing element.
      let depth = 1;
      let cursor = i;
      let contentEnd = html.length;
      let after = html.length;
      while (cursor < html.length) {
        let found = lower.indexOf(name, cursor);
        if (name === 'head') {
          const bodyStart = lower.indexOf('<body', cursor);
          if (bodyStart >= 0 && (found < 0 || bodyStart < found)) {
            const bodyBoundary = html[bodyStart + 5] ?? '';
            if (/[\s/>]/.test(bodyBoundary)) {
              contentEnd = bodyStart;
              after = bodyStart;
              break;
            }
            // Continue past this non-body tag without rescanning it.
            const nextClose = lower.indexOf('</head', cursor);
            if (nextClose < 0) break;
            found = nextClose + 2;
          }
        }
        if (found < 0) break;
        const open = html[found - 1] === '<';
        const close = html[found - 1] === '/' && html[found - 2] === '<';
        const boundary = html[found + name.length] ?? '';
        if ((open || close) && /[\s/>]/.test(boundary)) {
          const tagEnd = html.indexOf('>', found + name.length);
          if (tagEnd < 0) break;
          if (close) {
            depth--;
            if (depth === 0) {
              contentEnd = found - 2;
              after = tagEnd + 1;
              break;
            }
          } else if (name !== 'script' && name !== 'style' && name !== 'title') {
            depth++;
          }
        }
        cursor = found + name.length;
      }
      if (name === 'title' && !title) title = cleanText(html.slice(i, contentEnd));
      if (name === 'head') {
        const body = /<body\b/i.exec(html.slice(i, contentEnd));
        if (body) {
          contentEnd = i + body.index;
          after = contentEnd;
        }
        const head = html.slice(i, contentEnd);
        // Extract the title without including other head content.
        const nested = extractHeadTitle(head);
        if (nested && !title) title = nested;
      }
      i = after;
    }
    output += ' ';
  }
  const text = cleanText(output);
  return { text: text || title, title };
}

function extractHeadTitle(head: string): string {
  const cleaned = head
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<(script|style|template)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ');
  const m = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(cleaned);
  return m ? cleanText(m[1].replace(/<[^>]*>/g, ' ')) : '';
}

function normalizeWords(text: string): string {
  return text.normalize('NFKC').toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function matchesCompany(text: string, company: { company_number: string; company_name: string }): boolean {
  const number = String(company?.company_number ?? '').trim().toUpperCase();
  if (/^[A-Z0-9]{8}$/.test(number)) {
    const pattern = new RegExp(`(^|[^A-Z0-9])${number}(?=$|[^A-Z0-9])`, 'i');
    if (pattern.test(text)) return true;
  }
  const name = normalizeWords(String(company?.company_name ?? ''));
  if (name.length >= 2) {
    const haystack = ` ${normalizeWords(text)} `;
    if (haystack.includes(` ${name} `)) return true;
    const variants = [
      name.replace(/\blimited$/, 'ltd'),
      name.replace(/\bltd$/, 'limited'),
      name.replace(/\bpublic limited company$/, 'plc'),
      name.replace(/\bplc$/, 'public limited company'),
    ];
    if (variants.some(v => v !== name && haystack.includes(` ${v} `))) return true;
  }
  return false;
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = max;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end--;
  return text.slice(0, end);
}

export async function fetchWebsite(
  url: string,
  company: { company_number: string; company_name: string },
  fetcher: typeof fetch = fetch,
): Promise<any> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: Response | undefined;

  const operation = async () => {
    let current = validateUrl(url);
    for (let redirects = 0; ; redirects++) {
      await checkDns(current.hostname, controller.signal);
      if (controller.signal.aborted) throw new Error('Website request timed out.');

      const response = await fetcher.call(globalThis, current.href, {
        method: 'GET',
        redirect: 'manual',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: { Accept: 'text/html' },
        signal: controller.signal,
      });
      active = response;
      if (controller.signal.aborted) {
        cancel(response);
        throw new Error('Website request timed out.');
      }
      if (response.redirected) {
        cancel(response);
        throw new Error('Website transport followed an unexpected redirect.');
      }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        cancel(response);
        if (redirects >= MAX_REDIRECTS) throw new Error('Website exceeded the limit of 2 redirects.');
        const location = response.headers.get('location');
        if (!location) throw new Error('Website redirect has no Location header.');
        if (/[\u0000-\u0020\u007f\\]/.test(location)) throw new Error('Invalid characters in website redirect.');
        let target: string;
        try {
          target = new URL(location, current).href;
        } catch {
          throw new Error('Invalid website redirect.');
        }
        // Preserve the original authority so empty credentials cannot be normalised away.
        if (/^https:\/\//i.test(location)) validateUrl(location);
        else if (location.startsWith('//')) validateUrl('https:' + location);
        current = validateUrl(target);
        continue;
      }
      if (response.type === 'opaqueredirect') {
        cancel(response);
        throw new Error('Website redirect could not be inspected.');
      }
      if (!response.ok) {
        cancel(response);
        throw new Error(`Website returned HTTP ${response.status}.`);
      }
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.split(';')[0].trim().toLowerCase() !== 'text/html') {
        cancel(response);
        throw new Error('Website response is not text/html.');
      }
      const bytes = await readLimited(response, MAX_BYTES);
      const charset = /charset\s*=\s*["']?([^;\s"']+)/i.exec(contentType)?.[1] ?? 'utf-8';
      let decoder: TextDecoder;
      try {
        decoder = new TextDecoder(charset);
      } catch {
        decoder = new TextDecoder('utf-8');
      }
      const { text, title } = extractText(decoder.decode(bytes));
      const match = matchesCompany(`${title} ${text}`, company) ? 'confirmed' : 'unverified';
      const source = {
        source_url: current.href,
        retrieved_at: new Date().toISOString(),
        as_of: null,
      };
      const truncated = text.length > MAX_TEXT;
      return {
        status: 'complete' as const,
        url: current.href,
        title: title ? truncate(title, 300) : null,
        untrusted_third_party_text: truncate(text, MAX_TEXT),
        truncated,
        match,
        website_match: match,
        source,
        sources: [source],
        coverage: text
          ? { status: 'complete', ...(truncated ? { reason: 'The website extract was limited to 2,000 characters.' } : {}) }
          : { status: 'partial', reason: 'The website page contains no readable text.' },
        gaps: text ? [] : [{ field: 'website', reason: 'not_public', message: 'The website page contains no readable text.' }],
      };
    }
  };

  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        cancel(active);
        reject(new Error('Website request timed out after 5 seconds.'));
      }, TIMEOUT_MS);
    });
    return await Promise.race([operation(), timeout]);
  } catch (error) {
    controller.abort();
    cancel(active);
    const message = error instanceof Error ? error.message : 'Website request failed.';
    return {
      status: 'unavailable' as const,
      url,
      title: null,
      untrusted_third_party_text: '',
      website_match: 'unverified' as const,
      sources: [],
      coverage: { status: 'unavailable', reason: message },
      gaps: [{ field: 'website', reason: 'source_unavailable', message }],
      error: message,
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
