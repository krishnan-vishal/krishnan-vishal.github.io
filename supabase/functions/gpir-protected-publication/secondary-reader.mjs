import { createHmac, createHash, timingSafeEqual } from 'node:crypto';

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value).sort().map(k => [k, stable(value[k])])
  );
}

export function canFailover(status) {
  return [502, 503, 504].includes(status);
}

export async function readSecondary(env, input, fetchImpl = fetch) {
  if (env.GPIR_BCP_READER_ENABLED !== 'true') return null;

  const secret = env.GPIR_BCP_READ_SECRET || '';
  if (secret.length < 32) return null;

  try {
    const url = new URL(env.GPIR_BCP_READ_URL);

    if (url.protocol !== 'https:' ||
        url.username || url.password ||
        url.search || url.hash ||
        url.pathname !== '/api/bcp/read') return null;

    const response = await fetchImpl(url.href, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
      headers: {
        authorization: `Bearer ${secret}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        publicationId: input.publicationId,
        supabaseRecordId: input.supabaseRecordId
      })
    });

    if (!response.ok) return null;

    const result = await response.json();
    const p = result.publication;

    if (!p ||
        p.publicationId !== input.publicationId ||
        p.supabaseRecordId !== input.supabaseRecordId ||
        p.record?.fields?.gpirPublicationId !== input.publicationId ||
        p.record?.fields?.supabaseRecordId !== input.supabaseRecordId ||
        p.record?.fields?.publicationStatus !== 'CURRENT' ||
        p.record?.fields?.validationStatus !== 'PASS' ||
        !/^[a-f0-9]{64}$/.test(p.fingerprint || '')) return null;

    const body = JSON.stringify(stable(p));
    const digest = createHash('sha256').update(body).digest('hex');
    const signature = createHmac('sha256', secret)
      .update(body).digest('hex');

    if (result.integrity?.sha256 !== digest ||
        !/^[a-f0-9]{64}$/.test(result.integrity?.signature || ''))
      return null;

    if (!timingSafeEqual(
      Buffer.from(signature, 'hex'),
      Buffer.from(result.integrity.signature, 'hex')
    )) return null;

    return p;
  } catch {
    return null;
  }
}
