(function () {
  'use strict';
  const approved = Object.freeze({
    clientId: '911642a3-1bd7-478a-b304-5112f814bc7c',
    callback: 'https://chatgpt.com/connector/oauth/jKfClyGI-q2I',
    scopes: ['openid', 'offline_access']
  });
  const independent = Object.freeze({
    clientId: '63f98a49-88a2-4086-b061-699c1053a774',
    callback: 'https://chatgpt.com/connector/oauth/jKfClyGI-q2I',
    scopes: ['openid', 'offline_access', 'email']
  });
  const codex = Object.freeze({
    clientId: 'cedd0f19-95bc-48ff-bd73-63bdccb9cb39',
    callback: 'http://127.0.0.1:1456/callback/ENp2T2YTVfDX',
    scopes: ['openid', 'offline_access', 'email']
  });
  const powershell = Object.freeze({
    clientId: '192f3991-1279-4d45-bf44-c6d88d4a11b0',
    callback: 'http://127.0.0.1:1457/callback/',
    scopes: ['openid', 'offline_access', 'email']
  });
  const isReader = registration => registration === independent || registration === codex || registration === powershell;
  const status = document.getElementById('consent-status');
  const approve = document.getElementById('consent-approve');
  const deny = document.getElementById('consent-deny');
  const say = message => { status.textContent = message; };
  const disable = () => { approve.disabled = true; deny.disabled = true; };
  function redirectAllowed(value, registration) {
    try {
      const target = new URL(value), registered = new URL(registration.callback);
      return (target.protocol === 'https:' || ((registration === codex || registration === powershell) && target.protocol === 'http:' && target.hostname === '127.0.0.1')) && !target.username && !target.password &&
        target.origin === registered.origin && target.pathname === registered.pathname &&
        !target.hash && [...registered.searchParams].every(([k,v]) => target.searchParams.get(k) === v);
    } catch { return false; }
  }
  async function start() {
    disable();
    const ids = new URLSearchParams(location.search).getAll('authorization_id');
    if (ids.length !== 1 || !/^[A-Za-z0-9_-]{1,200}$/.test(ids[0])) {
      say('Missing or invalid authorization request. Start from your GPIR MCP connection.'); return;
    }
    const id = ids[0], auth = window.GPIR_SUPABASE_CLIENT?.auth;
    if (!auth?.oauth) { say('Authorization service unavailable.'); return; }
    const session = await auth.getSession();
    if (session.error) { say('Unable to verify your session.'); return; }
    if (!session.data?.session) {
      location.assign('/reader/sign-in/?returnTo=' + encodeURIComponent('/oauth/consent/?authorization_id=' + encodeURIComponent(id)));
      return;
    }
    async function checkIdentity(registration) {
      const { data, error } = await auth.getSession();
      const token = data?.session?.access_token;
      const projectUrl = window.GPIR_SUPABASE_PUBLIC_CONFIG?.url;
      if (error || !token || !projectUrl) return false;
      const response = await fetch(new URL(isReader(registration) ? '/functions/v1/gpir-mcp-parallel/consent-reader' : '/functions/v1/gpir-mcp/consent-owner', projectUrl), {
        headers: { Authorization: 'Bearer ' + token },
        cache: 'no-store',
        redirect: 'error'
      });
      return response.ok && (await response.json()).code === (isReader(registration) ? 'READER_VERIFIED' : 'OWNER_VERIFIED');
    }
    const {data,error} = await auth.oauth.getAuthorizationDetails(id);
    // Supabase returns OAuthRedirect rather than consent details for an existing grant.
    // Limit this branch to the exact registered PowerShell callback and Reader session.
    if (!error && data && typeof data.redirect_url === 'string' && !('authorization_id' in data)) {
      if (!redirectAllowed(data.redirect_url, powershell) || !await checkIdentity(powershell)) {
        say('Authorization request is not approved. No access has been granted.'); return;
      }
      const target = new URL(data.redirect_url);
      if (target.searchParams.getAll('code').length !== 1 || !target.searchParams.get('code') ||
          target.searchParams.getAll('state').length !== 1 || !target.searchParams.get('state') ||
          target.searchParams.has('error')) {
        say('Unable to complete authorization safely. Start a new request.'); return;
      }
      const kicker = document.querySelector('.reader-auth-kicker');
      if (kicker) kicker.textContent = 'Reader authorization';
      say('Existing PowerShell authorization verified. Returning to PowerShell.');
      location.assign(target.href);
      return;
    }
    const registration = data?.client?.id === independent.clientId ? independent : data?.client?.id === codex.clientId ? codex : data?.client?.id === powershell.clientId ? powershell : approved;
    if (error || !data || data.authorization_id !== id ||
        data.client?.id !== registration.clientId || data.redirect_uri !== registration.callback ||
        typeof data.scope !== 'string' ||
        data.scope.trim().split(/\s+/).filter(Boolean).some(scope => !registration.scopes.includes(scope))) {
      say('Authorization request is not approved. No access has been granted.'); return;
    }
    if (!await checkIdentity(registration)) { say(isReader(registration) ? 'This authorization is restricted to the dedicated GPIR MCP Reader.' : 'This authorization is restricted to the GPIR owner.'); return; }
    if (isReader(registration)) { const kicker = document.querySelector('.reader-auth-kicker'); if (kicker) kicker.textContent = 'Reader authorization'; }
    document.getElementById('consent-client').textContent = 'Application: ' + data.client.name;
    document.getElementById('consent-scopes').textContent = 'Requested scopes: ' + (data.scope || 'None listed');
    document.getElementById('consent-redirect').textContent = 'Return destination: ' + data.redirect_uri;
    say('Review the request and choose whether to grant access.');
    let busy = false;
    async function decide(allow) {
      if (busy) return;
      busy = true; disable();
      try {
        if (!await checkIdentity(registration)) throw new Error('OWNER_REQUIRED');
        const result = allow ? await auth.oauth.approveAuthorization(id,{skipBrowserRedirect:true}) :
          await auth.oauth.denyAuthorization(id,{skipBrowserRedirect:true});
        if (result.error || !redirectAllowed(result.data?.redirect_url, registration)) throw new Error('INVALID_REDIRECT');
        location.assign(result.data.redirect_url);
      } catch { say('Unable to complete authorization safely. Start a new request.'); }
    }
    approve.addEventListener('click', () => { void decide(true); });
    deny.addEventListener('click', () => { void decide(false); });
    approve.disabled = false; deny.disabled = false;
  }
  start().catch(() => { disable(); say('Authorization service unavailable. No further action was taken.'); });
})();
