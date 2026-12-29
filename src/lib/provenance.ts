export type CoverageStatus = 'complete' | 'partial' | 'unavailable' | 'not_applicable';

export interface Source {
  source_url: string;
  retrieved_at: string;
  as_of: string | null;
}

export type GapReason =
  | 'not_public'
  | 'not_filed'
  | 'could_not_parse'
  | 'out_of_scope_size'
  | 'source_unavailable'
  | 'pdf_only';

export interface Gap {
  field: string;
  reason: GapReason;
  message: string;
}

export interface Coverage {
  status: CoverageStatus;
  reason?: string;
  retrieved?: number;
  total?: number;
}

export const companyUrl = (n: string) =>
  `https://find-and-update.company-information.service.gov.uk/company/${encodeURIComponent(n)}`;

export const filingUrl = (n: string, transaction?: string) =>
  transaction
    ? `${companyUrl(n)}/filing-history/${encodeURIComponent(transaction)}/document?format=xhtml&download=0`
    : `${companyUrl(n)}/filing-history`;

export function uniqueSources(sources: Source[]): Source[] {
  const seen = new Set<string>();
  return sources.filter(s => {
    const k = `${s.source_url}|${s.retrieved_at}|${s.as_of}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function daysBetween(from: string, to: Date): number | null {
  const t = Date.parse(from);
  if (!Number.isFinite(t)) return null;
  return Math.floor((to.getTime() - t) / 86400000);
}

export function monthsBefore(now: Date, months: number): string {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}

export async function readLimited(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel();
    throw new Error(`Response exceeds ${maxBytes} bytes.`);
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error(`Response exceeds ${maxBytes} bytes.`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    all.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(all);
}
