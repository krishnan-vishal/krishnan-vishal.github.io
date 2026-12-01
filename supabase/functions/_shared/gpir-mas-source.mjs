const MAS_HOSTS = new Set(['mas.gov.sg', 'www.mas.gov.sg'])

function parseHttpsMasUrl(value, errorCode) {
    let parsed
    try {
        parsed = new URL(String(value || ''))
    } catch {
        throw new Error(errorCode)
    }
    if (parsed.protocol !== 'https:' || !MAS_HOSTS.has(parsed.hostname.toLowerCase()) || parsed.username || parsed.password) {
        throw new Error(errorCode)
    }
    return parsed
}

export function isApprovedMasOfficialUrl(value) {
    try {
        const parsed = parseHttpsMasUrl(value, 'MAS_SOURCE_REGISTRY_MISMATCH')
        return parsed.hostname.toLowerCase() === 'www.mas.gov.sg'
    } catch {
        return false
    }
}

export function canonicalMasDiscoveryUrl(value) {
    const parsed = parseHttpsMasUrl(value, 'MAS_DISCOVERY_URL_INVALID')
    parsed.hostname = 'www.mas.gov.sg'
    parsed.port = ''
    return parsed.toString()
}
