(function (root) {
    "use strict";

    const rules = Object.freeze([
        ["risk", /\b(fraud|scam|cyber(?:security)?|risk|aml|cft|sanction|illicit finance|financial crime)\b/i],
        ["regulation", /\b(regulat(?:ion|ory)|licen[cs](?:e|ing)|compliance|supervis(?:ion|ory)|authority|central bank|legislation|policy)\b/i],
        ["currency", /\b(stable[ -]?coins?|digital currenc(?:y|ies)|cbdc|tokeni[sz]ed deposit|crypto(?:currenc(?:y|ies)|assets?)?)\b/i],
        ["commercial", /\b(b2b|corporate|commercial|merchant|commerce|sme|deal|acquisition|partnership)\b/i],
        ["network", /\b(cross[ -]?border|remittance|instant payment|payment rail|payment network|clearing|settlement|infrastructure|interoperab(?:ility|le))\b/i]
    ]);
    const groups = Object.freeze([
        ["GOVERNED_TAXONOMY", 8, ["category", "subcategory", "subCategory", "eventType", "recordType", "dataClass", "gpirSection", "gpirSubsection", "topicIds", "topics", "themeIds", "themes"]],
        ["RELEVANT_ENTITIES", 4, ["entities", "relevantEntities", "organisation", "organization", "institution", "source"]],
        ["SUBSTANTIVE_CONTEXT", 3, ["title", "headline", "tickerHeadline", "summary", "narration", "whyItMatters", "keywords", "tags", "product"]]
    ]);

    function textValues(value, depth) {
        if (depth > 2 || value == null) return [];
        if (typeof value === "string" || typeof value === "number") {
            const text = String(value).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
                .replace(/\s+/g, " ").trim().slice(0, 2000);
            return text ? [text] : [];
        }
        if (Array.isArray(value)) return value.slice(0, 24).flatMap(item => textValues(item, depth + 1));
        if (typeof value === "object") return Object.values(value).slice(0, 24)
            .flatMap(item => textValues(item, depth + 1));
        return [];
    }

    function fieldValues(record, field) {
        if (field === "source" && record.source && typeof record.source === "object") {
            return textValues([
                record.source.name,
                record.source.organisation,
                record.source.organization,
                record.source.institution
            ], 0);
        }
        return textValues(record[field], 0);
    }

    function classification(input) {
        const record = input && typeof input === "object" && !Array.isArray(input)
            ? input : { category: input };
        const scores = Object.fromEntries(rules.map(([template]) => [template, 0]));
        const evidence = Object.fromEntries(rules.map(([template]) => [template, {}]));

        for (const [basis, weight, fields] of groups) {
            for (const field of fields) {
                for (const value of fieldValues(record, field)) {
                    for (const [template, pattern] of rules) {
                        if (!pattern.test(value)) continue;
                        scores[template] += weight;
                        evidence[template][basis] = (evidence[template][basis] || 0) + weight;
                    }
                }
            }
        }

        const highest = Math.max(...Object.values(scores));
        const template = highest > 0
            ? rules.find(([name]) => scores[name] === highest)[0]
            : "network";
        const winningEvidence = evidence[template];
        const basis = Object.entries(winningEvidence)
            .sort((left, right) => right[1] - left[1])[0]?.[0] || "DEFAULT_NETWORK";
        return { template, basis };
    }

    function selectTemplate(input) {
        return classification(input).template;
    }

    // A reader graphic is bound to a specific published record, not merely a topic.
    // The exact same key is used by the offline Satori generator and all readers.
    function recordKey(input) {
        if (!input || typeof input !== "object") return "";
        const id = typeof input.id === "string" ? input.id.trim() : "";
        const title = textValues(input.title || input.headline, 0)[0]?.slice(0, 120) || "";
        if (!id || id.length > 100 || !title) return "";
        return JSON.stringify([id, title]);
    }

    function describe(input) {
        const { template, basis } = classification(input);

        return Object.freeze({
            template,
            recordKey: recordKey(input),
            asset: "/assets/images/intelligence/templates/" + template + ".svg",
            evidenceType: "CONCEPTUAL",
            version: "M44-VISUAL-2",
            basis
        });
    }

    root.GPIRVisualContract = Object.freeze({
        selectTemplate,
        describe,
        recordKey
    });

    // Browser-only: retain the original asset unless a published, same-origin
    // contextual asset is explicitly listed. No per-record network lookup.
    if (typeof document !== "undefined" && typeof MutationObserver !== "undefined") {
        const selector = "img[data-gpir-visual-key]";
        let indexPromise;
        function getIndex() {
            if (!indexPromise) indexPromise = fetch("/assets/data/gpir-contextual-visuals.json", {
                cache: "no-cache", signal: AbortSignal.timeout(8000)
            }).then(response => {
                if (!response.ok) throw Error("visual index unavailable");
                return response.json();
            }).then(data => {
                const entries = data?.version === "M44-CONTEXTUAL-1" && Array.isArray(data.entries) ? data.entries : [];
                return new Map(entries.filter(entry =>
                    typeof entry.key === "string" &&
                    typeof entry.asset === "string" &&
                    /^\/assets\/images\/intelligence\/contextual\/[a-f0-9]{24}\.svg$/.test(entry.asset)
                ).map(entry => [entry.key, entry.asset]));
            }).catch(() => new Map());
            return indexPromise;
        }
        function bindImage(img) {
            const key = img.dataset.gpirVisualKey;
            if (!key || img.dataset.gpirVisualBound === key) return;
            img.dataset.gpirVisualBound = key;
            void getIndex().then(index => {
                const asset = index.get(key);
                if (!asset || img.dataset.gpirVisualKey !== key || !img.isConnected) return;
                const fallback = img.getAttribute("src");
                const loaded = () => {
                    if (img.getAttribute("src") === asset && img.naturalWidth > 0)
                        img.dataset.gpirVisualOrigin = "SATORI_CONTEXTUAL";
                };
                img.addEventListener("load", loaded, { once: true });
                img.addEventListener("error", () => {
                    if (img.getAttribute("src") === asset && fallback) {
                        img.removeEventListener("load", loaded);
                        img.setAttribute("src", fallback);
                        delete img.dataset.gpirVisualOrigin;
                    }
                }, { once: true });
                img.setAttribute("src", asset);
            });
        }
        function scan(node) {
            if (node?.matches?.(selector)) bindImage(node);
            node?.querySelectorAll?.(selector).forEach(bindImage);
        }
        const start = () => {
            scan(document);
            new MutationObserver(changes => {
                for (const change of changes) for (const added of change.addedNodes) scan(added);
            }).observe(document.documentElement, { childList: true, subtree: true });
        };
        if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
        else start();
    }

})(globalThis);
