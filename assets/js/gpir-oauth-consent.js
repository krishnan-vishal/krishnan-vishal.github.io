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
  const copilot = Object.freeze({
    clientId: '8fcfef08-ffd6-4433-a42a-e9c87d4bd706',
    callback: 'http://127.0.0.1:33418/',
    scopes: ['openid', 'offline_access', 'email']
  });
  const readerRegistrations = Object.freeze([independent, codex, powershell, copilot]);
  const isReader = registration => readerRegistrations.includes(registration) || registration?.managed === true;
  // Managed clients must have a single exact approved callback and a valid
  // registration in the server-side grant registry. Never trust client claims.
  function managedRegistration(clientId, callback) {
    try {
      if (clientId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clientId)) return null;
      const url = new URL(callback);
      if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port)) ||
          url.username || url.password || url.search || url.hash || url.href !== callback) return null;
      return Object.freeze({clientId, callback, managed:true, scopes:['openid','offline_access','email']});
    } catch { return null; }
  }
  function managedRedirect(value) {
    try {
      const target = new URL(value);
      if ([...target.searchParams.keys()].some(key => key !== 'code' && key !== 'state')) return null;
      target.search = '';
      return managedRegistration(null, target.href);
    } catch { return null; }
  }
  const status = document.getElementById('consent-status');
  const approve = document.getElementById('consent-approve');
  const deny = document.getElementById('consent-deny');
  const say = message => { status.textContent = message; };
  const disable = () => { approve.disabled = true; deny.disabled = true; };
  // Bound UI waits, never retry an approval whose server outcome is unknown.
  function bounded(operation, stage, ms = 12000) {
    let timer;
    return Promise.race([
      Promise.resolve().then(operation),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(stage + '_TIMEOUT')), ms); })
    ]).finally(() => clearTimeout(timer));
  }
  function redirectAllowed(value, registration) {
    try {
      const target = new URL(value), registered = new URL(registration.callback);
      return (target.protocol === 'https:' || ((registration === codex || registration === powershell || registration === copilot || registration?.managed === true) && target.protocol === 'http:' && target.hostname === '127.0.0.1')) && !target.username && !target.password &&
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
    const session = await bounded(() => auth.getSession(), 'SESSION');
    if (session.error) {
      // A browser session error is distinct from a connector refresh-token error.
      say('Unable to verify your GPIR session. Sign in again, then reconnect the existing MCP app.'); return;
    }
    if (!session.data?.session) {
      location.assign('/reader/sign-in/?returnTo=' + encodeURIComponent('/oauth/consent/?authorization_id=' + encodeURIComponent(id)));
      return;
    }
    async function checkIdentity(registration) {
      const { data, error } = await bounded(() => auth.getSession(), 'IDENTITY_SESSION');
      const token = data?.session?.access_token;
      const projectUrl = window.GPIR_SUPABASE_PUBLIC_CONFIG?.url;
      if (error || !token || !projectUrl) return false;
      const endpoint = new URL(isReader(registration) ? '/functions/v1/gpir-mcp-parallel/consent-reader' : '/functions/v1/gpir-mcp/consent-owner', projectUrl);
      if (isReader(registration)) {
        if (registration.clientId) endpoint.searchParams.set('client_id', registration.clientId);
        endpoint.searchParams.set('redirect_uri', registration.callback);
      }
      const response = await fetch(endpoint, {
        headers: { Authorization: 'Bearer ' + token },
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(10000)
      });
      return response.ok && (await response.json()).code === (isReader(registration) ? 'READER_VERIFIED' : 'OWNER_VERIFIED');
    }
    const {data,error} = await bounded(() => auth.oauth.getAuthorizationDetails(id), 'DETAILS');
    // Supabase returns OAuthRedirect rather than consent details for an existing grant.
    // The redirect-only response omits client identity. Never infer owner
    // authorization from the shared ChatGPT callback; require Reader verification.
    // The authorization server binds the code to its registered client and PKCE.
    if (!error && data && typeof data.redirect_url === 'string' && !('authorization_id' in data)) {
      const readerRegistration = readerRegistrations.find(r => redirectAllowed(data.redirect_url, r)) || managedRedirect(data.redirect_url);
      if (!readerRegistration || !await checkIdentity(readerRegistration)) {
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
      say('Existing Reader authorization verified. Returning to the registered application.');
      location.assign(target.href);
      return;
    }
    const registration = readerRegistrations.find(r => data?.client?.id === r.clientId) ||
      (data?.client?.id === approved.clientId ? approved : managedRegistration(data?.client?.id, data?.redirect_uri));
    if (error || !data || !registration || data.authorization_id !== id ||
        data.client?.id !== registration.clientId || data.redirect_uri !== registration.callback ||
        typeof data.scope !== 'string' ||
        data.scope.trim().split(/\s+/).filter(Boolean).some(scope => !registration.scopes.includes(scope)) ||
        (registration.managed && !['openid','offline_access'].every(scope => data.scope.trim().split(/\s+/).includes(scope)))) {
      say('Authorization request is not approved. No access has been granted.'); return;
    }
    if (!await checkIdentity(registration)) { say(isReader(registration) ? 'This authorization requires an individually approved GPIR MCP Reader and registered client.' : 'This authorization is restricted to the GPIR owner.'); return; }
    if (isReader(registration)) { const kicker = document.querySelector('.reader-auth-kicker'); if (kicker) kicker.textContent = 'Reader authorization'; }
    document.getElementById('consent-client').textContent = 'Application: ' + data.client.name;
    document.getElementById('consent-scopes').textContent = 'Requested scopes: ' + (data.scope || 'None listed');
    document.getElementById('consent-redirect').textContent = 'Return destination: ' + data.redirect_uri;
    say('Review the request and choose whether to grant access.');
    let busy = false;
    async function decide(allow) {
      if (busy) return;
      busy = true; disable();
      say('Verifying your identity and completing authorization…');
      try {
        if (!await checkIdentity(registration)) throw new Error('OWNER_REQUIRED');
        const result = await bounded(() => allow ? auth.oauth.approveAuthorization(id,{skipBrowserRedirect:true}) :
          auth.oauth.denyAuthorization(id,{skipBrowserRedirect:true}), 'DECISION');
        if (result.error || !redirectAllowed(result.data?.redirect_url, registration)) throw new Error('INVALID_REDIRECT');
        const target = new URL(result.data.redirect_url);
        if (allow && (target.searchParams.getAll('code').length !== 1 || !target.searchParams.get('code') ||
            target.searchParams.getAll('state').length !== 1 || !target.searchParams.get('state') ||
            target.searchParams.has('error'))) throw new Error('INVALID_REDIRECT');
        say('Returning to the registered application…');
        location.assign(target.href);
      } catch { say('Authorization could not be confirmed. Do not retry this request. Return to the existing MCP app and start a fresh connection.'); }
    }
    approve.addEventListener('click', () => { void decide(true); });
    deny.addEventListener('click', () => { void decide(false); });
    approve.disabled = false; deny.disabled = false;
  }
  start().catch(() => { disable(); say('Authorization service unavailable or timed out. Return to the existing MCP app and start a fresh connection.'); });
})();
