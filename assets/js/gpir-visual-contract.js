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
        const context = [record.title, record.headline, record.summary, record.narration].filter(Boolean).join(" ");
        if (/\bsettlement\b/i.test(context) && /\b(?:allegations|lawsuit|litigation|court|bankruptcy|legal settlement|settlement negotiations)\b/i.test(context) &&
            !/\b(?:stablecoins?|USDC|USDT|blockchain|tokeni[sz](?:ed|ation)|crypto(?:currency)?|digital assets?)\b/i.test(context))
            return { template: "regulation", basis: "SUBSTANTIVE_CONTEXT" };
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
            asset: "/assets/images/intelligence/templates/" + template + ".svg",
            evidenceType: "CONCEPTUAL",
            version: "M44-VISUAL-2",
            basis
        });
    }

    // The record is held only in memory for this reader session, never published
    // into a public manifest or used to expand reader access.
    const governedRecords = new WeakMap();
    function registerGovernedRecord(image, record) {
        if (!image || !record || record.status !== "GPIR_CLASSIFIED" ||
            record.dataClass || !["CONTENT_VERIFIED", "SOURCE_VERIFIED"].includes(record.contentStatus) ||
            (record.publicationStatus != null && record.publicationStatus !== "approved") ||
            (record.publication_status != null && record.publication_status !== "approved") ||
            !recordKey(record) || recordKey(record) !== image.dataset.gpirVisualKey) return false;
        try {
            const url = new URL(record.source?.url || record.canonicalUrl);
            if (url.protocol !== "https:" || url.username || url.password || !record.source?.name) return false;
            governedRecords.set(image, { record, sourceUrl: url.href });
            return true;
        } catch { return false; }
    }
    root.GPIRVisualContract = Object.freeze({
        selectTemplate,
        describe,
        recordKey,
        registerGovernedRecord
    });

    // Browser-only: retain the original asset unconditionally; attach optional
    // same-origin contextual artwork only for explicitly indexed records.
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
                ).map(entry => [entry.key, entry]));
            }).catch(() => new Map());
            return indexPromise;
        }
        function bindImage(img) {
            const key = img.dataset.gpirVisualKey;
            if (!key || img.dataset.gpirVisualBound === key) return;
            img.dataset.gpirVisualBound = key;
            void getIndex().then(async index => {
                let entry = index.get(key);
                // The public/entitled archive already performed governed retrieval.
                // When no reviewed static asset exists, render the same shared
                // evidence specification locally on explicit reader interaction.
                if (!entry && governedRecords.has(img)) {
                    try {
                        const { record, sourceUrl } = governedRecords.get(img);
                        const { selectComposition } = await import("/assets/js/gpir-visual-synthesis.mjs");
                        const analysis = selectComposition(record);
                        if (analysis) entry = { analysis: { ...analysis, sourceUrl }, asset: null };
                    } catch { /* No inferred evidence; retain the ordinary card. */ }
                }
                if (!entry || img.dataset.gpirVisualKey !== key || !img.isConnected) return;
                // Never replace or resize an established Smart Card or reader graphic.
                // Additional artwork is an optional, collapsed reader-controlled view.
                const hiddenWrapper = img.closest('[aria-hidden="true"]:not(img)');
                const anchor = hiddenWrapper || img;
                const details = document.createElement("details");
                details.className = "gpir-contextual-supplement";
                details.style.cssText = "display:block;max-width:100%;min-width:0;margin:8px 0";
                details.dataset.gpirVisualOrigin = !entry.asset ? "GOVERNED_LIVE_ANALYSIS" : entry.analysis ? "ECHARTS_CONTEXTUAL" : "LEGACY_CONTEXTUAL";
                const summary = document.createElement("summary");
                summary.textContent = entry.analysis ? "Explore the evidence" : "View contextual intelligence graphic";
                summary.style.cssText = "cursor:pointer;font-size:0.875rem;overflow-wrap:anywhere";
                details.append(summary);
                details.addEventListener("toggle", () => {
                    if (!details.open || details.dataset.gpirVisualLoaded === "true") return;
                    details.dataset.gpirVisualLoaded = "true";
                    if (entry.asset) {
                    const graphic = document.createElement("img");
                    graphic.alt = "Supplementary contextual intelligence graphic for " + (JSON.parse(key)[1] || "this record");
                    graphic.decoding = "async";
                    graphic.style.cssText = "display:block;width:100%;max-width:1000px;height:auto;object-fit:contain;margin:8px 0";
                    graphic.addEventListener("error", () => details.remove(), { once: true });
                    graphic.src = entry.asset;
                    details.append(graphic);
                    }
                    if (entry.analysis) {
                        const explore = document.createElement("button");
                        explore.type = "button";
                        explore.textContent = "Open interactive analysis";
                        explore.addEventListener("click", async () => {
                            explore.disabled = true;
                            try {
                                const { mountReader } = await import("/assets/js/gpir-openui-reader.bundle.mjs");
                                const host = document.createElement("div");
                                if (!details.isConnected) return;
                                details.append(host);
                                const unmount = mountReader(host, entry.analysis);
                                if (!unmount) { host.remove(); throw Error("Invalid analytical evidence"); }
                                // Release React/ECharts when archive filters remove a card.
                                const observer = new MutationObserver(() => {
                                    if (!host.isConnected) { observer.disconnect(); unmount(); }
                                });
                                observer.observe(document.documentElement, { childList: true, subtree: true });
                                explore.hidden = true;
                            } catch {
                                explore.disabled = false;
                                explore.textContent = "Interactive analysis unavailable. Retry";
                            }
                        });
                        details.append(explore);
                    }
                    if (typeof entry.description === "string" && entry.description.length > 0 && entry.description.length <= 800) {
                        const transcript = document.createElement("p");
                        transcript.textContent = entry.description;
                        transcript.style.cssText = "font-size:0.925rem;line-height:1.5;overflow-wrap:anywhere;margin:6px 0";
                        details.append(transcript);
                    }
                });
                const card = anchor.closest("article,li");
                const panel = anchor.closest("[data-gpir-visual-template]");
                const timelineBody = anchor.closest(".smp-dev-body");
                if (timelineBody) timelineBody.append(details);
                else if (card && !card.closest('[aria-hidden="true"]')) card.append(details);
                else if (panel && panel !== anchor && !panel.closest('[aria-hidden="true"]')) panel.after(details);
                else anchor.after(details);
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
