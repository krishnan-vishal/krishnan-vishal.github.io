export const gpirMcpOAuthClientId = '911642a3-1bd7-478a-b304-5112f814bc7c';

// Unverified claims can only deny access here. Each caller still authenticates
// other credentials through its existing verification path.
export function isGpirMcpOAuthToken(token) {
    if (typeof token !== 'string') return false;
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    try {
        const payload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        const claims = JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, '=')));
        return claims.role === "gpir_mcp_reader" || claims.aud === "https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-mcp-parallel" || (Array.isArray(claims.aud) && claims.aud.includes("https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-mcp-parallel")) || claims.client_id === gpirMcpOAuthClientId || claims.client_id === '63f98a49-88a2-4086-b061-699c1053a774' || claims.sub === 'ffda3dba-df36-4281-b978-7b387f68811f';
    } catch {
        return false;
    }
}

export function isGpirMcpOAuthRequest(request) {
    const token = /^Bearer\s+([^\s]+)$/i.exec(request.headers.get('authorization') || '')?.[1];
    return isGpirMcpOAuthToken(token);
}
