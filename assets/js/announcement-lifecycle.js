/* GPIR Global Announcements deterministic live/archive lifecycle. */
(function(root, factory){
    const api = factory();
    if(typeof module === "object" && module.exports) module.exports = api;
    if(root) root.GPIRAnnouncementLifecycle = api;
})(typeof window !== "undefined" ? window : globalThis, function(){
    const LIVE_WINDOW_MS = 12 * 60 * 60 * 1000;

    const TICKER_WINDOW_HOURS = 72;
    const TICKER_LABELS = Object.freeze({
        LIVE: "LIVE INTELLIGENCE",
        RECENT: "RECENT INTELLIGENCE",
        LATEST_VERIFIED: "LATEST VERIFIED INTELLIGENCE",
        HISTORICAL: "HISTORICAL INTELLIGENCE"
    });
    function tickerFreshness(timestamp, now = Date.now()){
        const age = (now - Date.parse(timestamp)) / 3600000;
        if (!Number.isFinite(age) || age < 0) return null;
        if (age <= 12) return "LIVE";
        if (age <= 48) return "RECENT";
        if (age <= TICKER_WINDOW_HOURS) return "LATEST_VERIFIED";
        return "HISTORICAL";
    }

    // Additive tier classification: existing LIVE/RECENT semantics stay intact.
    const RELAY_TIERS = Object.freeze([4,8,12,18,24,48,72]);
    function relayTier(timestamp, now = Date.now()){
        const age = (now - Date.parse(timestamp)) / 3600000;
        return Number.isFinite(age) && age >= 0 ? RELAY_TIERS.find(hours => age <= hours) ?? null : null;
    }
    // Preserve the approved urgency order within each freshness class. A
    // priority arrival moves to the front; it never changes an item's age.
    const RELAY_CATEGORY_PRIORITY = Object.freeze([
        "Payment Suspension", "Regulatory", "AML / CFT", "Payment Infrastructure",
        "Cross-Border Payments", "Open Banking", "Digital Banking", "M&A",
        "Licensing", "Payments", "FinTech"
    ]);
    function relayCategoryPriority(item){
        const label = String(item.category || "").toLowerCase();
        const normalized = label === "regulatory actions" ? "regulatory" :
            ["aml", "aml cft", "aml/cft"].includes(label) ? "aml / cft" : label;
        const rank = RELAY_CATEGORY_PRIORITY.findIndex(category =>
            category.toLowerCase() === normalized);
        return rank < 0 ? RELAY_CATEGORY_PRIORITY.length : rank;
    }
    function prioritizeRelay(items, now = Date.now()){
        const freshnessRank = item => item.freshnessTierHours <= 12 ? 0 : item.freshnessTierHours <= 48 ? 1 : 2;
        return items.map(item => ({...item, freshnessTierHours:relayTier(item.publishedAt,now)}))
            .filter(item => item.freshnessTierHours !== null)
            .sort((a,b) => freshnessRank(a)-freshnessRank(b) ||
                relayCategoryPriority(a)-relayCategoryPriority(b) ||
                a.freshnessTierHours-b.freshnessTierHours ||
                Date.parse(b.publishedAt)-Date.parse(a.publishedAt) ||
                String(a.id || "").localeCompare(String(b.id || "")));
    }

    function publicationInstant(record){
        // Freshness is tied to the authoritative source publication, never
        // to the later GPIR validation/publication workflow timestamp. Using
        // publishedAt here made old source events look LIVE for 24 hours when
        // GPIR promoted them from the candidate queue.
        const explicit = record && (record.sourcePublicationTimestamp || record.publicationTimestamp);
        if(explicit && !Number.isNaN(Date.parse(explicit))) return new Date(explicit);
        const date = record && (record.sourcePublicationDate || record.publicationDate || record.publishedDate);
        const time = record && (record.sourcePublicationTime || record.publicationTime);
        if(!/^\d{4}-\d{2}-\d{2}$/.test(date || "") || !/^\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/.test(time || "")) return null;
        const instant = new Date(`${date}T${time}`);
        return Number.isNaN(instant.getTime()) ? null : instant;
    }

    function isPublished(record){
        return Boolean(record && record.status === "GPIR_CLASSIFIED" && record.contentStatus !== "CONTENT_UNDER_REVIEW" && record.lifecycleStatus !== "DEVELOPING");
    }

    function isLive(record, now = new Date()){
        if(!isPublished(record)) return false;
        const published = publicationInstant(record);
        if(!published) return false;
        const age = now.getTime() - published.getTime();
        return age >= 0 && age < LIVE_WINDOW_MS;
    }

    function partition(records, now = new Date()){
        const published = (records || []).filter(isPublished);
        const live = published.filter(record => isLive(record, now));
        const liveIds = new Set(live.map(record => record.id));
        return {
            live,
            archive: published.filter(record => !liveIds.has(record.id)),
            developing: (records || []).filter(record => !isPublished(record))
        };
    }

    function searchableText(record){
        return [
            record.headline, record.title, record.tickerHeadline, record.summary,
            record.country, record.region, record.category,
            record.subcategory, record.subCategory,
            record.publicationDate, record.publishedDate,
            record.sourceName, record.source && record.source.name,
            record.gpirSection, record.gpirSubsection,
            ...(record.tags || []), ...(record.keywords || [])
        ].filter(Boolean).join(" ").toLowerCase();
    }

    function query(records, rawQuery){
        const stop = new Set(["a","an","and","in","of","on","the","to","for","from","latest","change","changes","update","updates","announcement","announcements"]);
        const tokens = String(rawQuery || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").split(/\s+/).filter(token => token.length > 1 && !stop.has(token));
        if(!tokens.length) return [];
        return (records || []).filter(isPublished).map(record => {
            const text = searchableText(record);
            const matches = tokens.filter(token => text.includes(token));
            return { record, score: matches.length, required: Math.max(1, Math.ceil(tokens.length * 0.6)) };
        }).filter(item => item.score >= item.required)
            .sort((left, right) => right.score - left.score || String(right.record.publicationDate || right.record.publishedDate || "").localeCompare(String(left.record.publicationDate || left.record.publishedDate || "")))
            .map(item => item.record);
    }

    return { LIVE_WINDOW_MS, TICKER_WINDOW_HOURS, TICKER_LABELS, tickerFreshness, RELAY_TIERS, relayTier, prioritizeRelay, publicationInstant, isPublished, isLive, partition, searchableText, query };
});
