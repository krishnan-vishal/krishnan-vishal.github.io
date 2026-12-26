// Admission to the normal subscriber checks only. Never use for owner commands,
// direct database access, OAuth consent, billing or machine authorization.
const project = 'https://qlnvhfapctcpzqyuhhth.supabase.co';
export async function confirmedAdminWebSession(request, fetchImpl = fetch,
  getEnv = name => globalThis.Deno?.env.get(name)) {
  try {
    const token = /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') || '')?.[1];
    if (!token || token.length > 8192 || token.split('.').length !== 3) return false;
    const raw = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const c = JSON.parse(atob(raw.padEnd(Math.ceil(raw.length / 4) * 4, '=')));
    // Claims only narrow eligibility. Supabase must validate this same bearer.
    if (c.iss !== project + '/auth/v1' || c.aud !== 'authenticated' ||
        !['authenticated', 'gpir_mcp_reader'].includes(c.role) ||
        'client_id' in c || c.is_anonymous !== false || !c.session_id ||
        !c.sub || !Number.isFinite(c.exp) || c.exp <= Date.now()/1000 ||
        getEnv('SUPABASE_URL') !== project) return false;
    const publishable = getEnv('SUPABASE_ANON_KEY') || getEnv('GPIR_SUPABASE_PUBLISHABLE_KEY');
    if (!publishable) return false;
    const headers = new Headers({Authorization: 'Bearer ' + token});
    headers.set('apikey', publishable);
    const response = await fetchImpl(project + '/auth/v1/user', {
      headers,
      redirect: 'error', signal: AbortSignal.timeout(4000)
    });
    if (!response.ok) return false;
    const user = await response.json();
    return user.id === c.sub && user.is_anonymous === false &&
      Boolean(user.email_confirmed_at) && user.app_metadata?.gpir_admin_reader === true;
  } catch { return false; }
}
