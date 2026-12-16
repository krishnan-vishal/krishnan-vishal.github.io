// Trusted orchestrator adapter. No direct insert fallback.
export async function stageRawRecord(client, record) {
  if (!record || record.ingestion_status !== 'RAW' || 'id' in record || 'rejection_reason' in record) throw new Error('M31_RAW_INPUT_REJECTED');
  const {data,error}=await client.rpc('gpir_m31_stage_raw',{p_record:record});
  if(error || typeof data!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data)) throw new Error('M31_RAW_STAGE_FAILED');
  return data;
}
