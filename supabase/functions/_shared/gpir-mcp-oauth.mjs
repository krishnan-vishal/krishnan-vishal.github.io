export const gpirMcpOAuthClientId = '911642a3-1bd7-478a-b304-5112f814bc7c';

// Unverified claims can only deny access here. Each caller still authenticates
// other credentials through its existing verification path.
export function isGpirMcpOAuthToken(token) {
    if (typeof token !== 'string') return false;
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    try {
        const payload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        return JSON.parse(atob(payload)).client_id === gpirMcpOAuthClientId;
    } catch {
        return false;
    }
}

export function isGpirMcpOAuthRequest(request) {
    const token = /^Bearer\s+([^\s]+)$/i.exec(request.headers.get('authorization') || '')?.[1];
    return isGpirMcpOAuthToken(token);
}
