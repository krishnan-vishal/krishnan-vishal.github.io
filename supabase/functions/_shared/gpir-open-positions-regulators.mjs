const cbkRegister = 'https://www.cbk.gov.kw/en/supervision/regulated-entities/exchange-companies';

// Only the exact official listing is read. Employer URLs found in it are
// provenance for review and are never added to the network allowlist.
export async function discoverCbkExchangeCompanies(fetchImpl = fetch) {
    const response = await fetchImpl(cbkRegister, {
        method: 'GET', redirect: 'error', signal: AbortSignal.timeout(6000),
        headers: { accept: 'text/html' }
    });
    if (!response.ok || (response.url && response.url !== cbkRegister) ||
        !/^text\/html\b/i.test(response.headers.get('content-type') || ''))
        throw Error('VACANCY_REGULATOR_UNAVAILABLE');
    const reader = response.body?.getReader();
    if (!reader) throw Error('VACANCY_REGULATOR_UNAVAILABLE');
    const decoder = new TextDecoder();
    let length = 0;
    let html = '';
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            length += value.byteLength;
            if (length > 2_000_000) {
                await reader.cancel();
                throw Error('VACANCY_REGULATOR_RESPONSE_LIMIT');
            }
            html += decoder.decode(value, { stream: true });
        }
        html += decoder.decode();
    } finally {
        reader.releaseLock();
    }
    const entries = [...html.matchAll(/<div class="list-item list-office">\s*<h4>\s*<span class="counter">(\d+)\.<\/span>([^<]+)<\/h4>\s*<ul\b[^>]*>([\s\S]*?)<\/ul>/g)];
    const markers = html.match(/<div class="list-item list-office">/g) || [];
    if (!entries.length || entries.length !== markers.length ||
        entries.some((match, index) => Number(match[1]) !== index + 1))
        throw Error('VACANCY_REGULATOR_INVENTORY_INCOMPLETE');
    const employers = entries.map(([, , name, detail]) => {
        const employer = name.replace(/&amp;/g, '&').trim();
        const url = detail.match(/<span class="lbl">\s*Website\s*<\/span>[\s\S]*?<a\b[^>]*href="(https:\/\/[^"]+)"/i)?.[1];
        return { employer, ...(url ? { website: url } : {}) };
    });
    if (new Set(employers.map(entry => entry.employer.toLowerCase())).size !== employers.length)
        throw Error('VACANCY_REGULATOR_INVENTORY_IDENTITY');
    return { regulator: 'CBK', countryCode: 'KW', register: cbkRegister, employers };
}
