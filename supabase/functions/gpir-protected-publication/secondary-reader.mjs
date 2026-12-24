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

// The reader retains its original publication-or-null interface. Reconciliation
// additionally needs to distinguish confirmed absence from an unavailable or
// untrusted read; treating every failure as absence causes unnecessary writes.
export async function inspectSecondary(env, input, fetchImpl = fetch) {
  if (env.GPIR_BCP_READER_ENABLED !== 'true') return { status: 'UNAVAILABLE' };

  const secret = env.GPIR_BCP_READ_SECRET || '';
  if (secret.length < 32) return { status: 'UNAVAILABLE' };

  try {
    const url = new URL(env.GPIR_BCP_READ_URL);

    if (url.protocol !== 'https:' ||
        url.username || url.password ||
        url.search || url.hash ||
        url.pathname !== '/api/bcp/read') return { status: 'UNAVAILABLE' };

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

    if (!response.ok) {
      if (response.status === 404) {
        const result = await response.json().catch(() => null);
        if (result?.error === 'BCP_RECORD_UNAVAILABLE') return { status: 'MISSING' };
      }
      if (response.status === 409) return { status: 'INVALID' };
      return { status: 'UNAVAILABLE' };
    }

    const result = await response.json().catch(() => null);
    const p = result?.publication;

    if (!p ||
        p.publicationId !== input.publicationId ||
        p.supabaseRecordId !== input.supabaseRecordId ||
        p.record?.fields?.gpirPublicationId !== input.publicationId ||
        p.record?.fields?.supabaseRecordId !== input.supabaseRecordId ||
        p.record?.fields?.publicationStatus !== 'CURRENT' ||
        p.record?.fields?.validationStatus !== 'PASS' ||
        !/^[a-f0-9]{64}$/.test(p.fingerprint || '')) return { status: 'INVALID' };

    const body = JSON.stringify(stable(p));
    const digest = createHash('sha256').update(body).digest('hex');
    const signature = createHmac('sha256', secret)
      .update(body).digest('hex');

    if (result.integrity?.sha256 !== digest ||
        !/^[a-f0-9]{64}$/.test(result.integrity?.signature || ''))
      return { status: 'INVALID' };

    if (!timingSafeEqual(
      Buffer.from(signature, 'hex'),
      Buffer.from(result.integrity.signature, 'hex')
    )) return { status: 'INVALID' };

    return { status: 'VERIFIED', publication: p };
  } catch {
    return { status: 'UNAVAILABLE' };
  }
}

export async function readSecondary(env, input, fetchImpl = fetch) {
  const result = await inspectSecondary(env, input, fetchImpl);
  return result.status === 'VERIFIED' ? result.publication : null;
}
