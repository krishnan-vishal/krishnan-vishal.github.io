// RAW adapter accepts one operation, never a privileged client or a fallback.
export function scopedStagingUrl(value, projectUrl) {
  try {
    const url = new URL(value), project = new URL(projectUrl).hostname.split('.')[0];
    const user = decodeURIComponent(url.username);
    if (!/^[a-z0-9]{20}$/.test(project) || !['postgres:','postgresql:'].includes(url.protocol) ||
        !url.password || url.pathname !== '/postgres' || url.search || url.hash ||
        !((url.hostname === 'db.'+project+'.supabase.co' && user === 'gpir_m31_stage_client' && (!url.port || url.port === '5432')) ||
          (url.hostname.endsWith('.pooler.supabase.com') && user === 'gpir_m31_stage_client.'+project && ['5432','6543'].includes(url.port))))
      throw Error();
    return url.href;
  } catch { throw Error('M31_SCOPED_CREDENTIAL_REQUIRED'); }
}
export async function stageRawRecord(insert, record) {
  if (!record || record.ingestion_status !== 'RAW' || 'id' in record || 'rejection_reason' in record) throw new Error('M31_RAW_INPUT_REJECTED');
  let data;
  try { data = await insert(record); }
  catch (error) { if (error?.code === 'PT429') throw Error('M31_RAW_QUOTA_EXCEEDED'); throw Error('M31_RAW_STAGE_FAILED'); }
  if(typeof data !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data)) throw Error('M31_RAW_STAGE_FAILED');
  return data;
}
