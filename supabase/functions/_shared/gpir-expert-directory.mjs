export async function expertDirectory(params, access, load) {
    if (access !== 'ALLOW') return { access };
    const read = name => (params.get(name) || '').trim().slice(0, 100);
    const page = Math.max(1, Math.min(1000, Number.parseInt(read('page'), 10) || 1));
    const letter = read('letter').toUpperCase();
    const profile = read('profile');
    if (profile && !/^gpir-expert:[0-9a-f]{32}$/.test(profile)) return { access, cards: [], total: 0, regions: [], jurisdictions: [], topics: [] };
    const result = await load({
        p_query: profile || read('q'), p_region: profile ? '' : read('region'), p_industry: '',
        p_topic: profile ? '' : read('topic'), p_title: '', p_letter: profile ? '' : /^[A-Z]$/.test(letter) ? letter : '', p_page: profile ? 1 : page, p_jurisdiction: profile ? '' : read('jurisdiction')
    });
    if (!Array.isArray(result?.cards) || !Number.isSafeInteger(result?.total)) throw Error('Invalid directory');
    if (profile && (result.cards.some(card => card.id !== profile) || result.cards.length > 1 || result.total > 1))
        throw Error('Expert identity mismatch');
    return { ...result, access };
}
