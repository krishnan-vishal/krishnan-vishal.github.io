/*=====================================================
  GPIR GLOBAL ANNOUNCEMENTS — REAL-TIME INTELLIGENCE ENGINE
  + TRUST / SOURCE VERIFICATION LAYER

  Renders the Global Announcements ticker from a structured JSON
  record set (assets/data/announcements.json), and turns each
  ticker item into a source-linked GPIR intelligence record: a
  detail panel showing category, country, summary, "why it
  matters", full source attribution and two actions — Read
  Original Source (opens the real publisher, new tab, only for
  a domain-verified source) and Explore Related GPIR Intelligence
  (navigates to the mapped GPIR chapter, only where a genuine
  mapping exists).

  Every record's source is passed through assets/js/trust-engine.js
  at render time: SOURCE TRUST (does the cited URL genuinely belong
  to the claimed organization) and CONTENT STATUS (has GPIR reviewed
  the summarised content) are tracked as two separate axes rather
  than one blended "trusted" flag — a verified source does not by
  itself make the record's content beyond question.

  Governance: a record's source is never fabricated, and a source
  link is never rendered as directly clickable unless the trust
  engine resolves it to SOURCE_VERIFIED. Records without a reliably
  identified primary source, or whose editorial status is not yet
  GPIR_CLASSIFIED, do not reach the public ticker — see
  assets/data/announcements.json.
======================================================*/

(function(){

    const DATA_URL = "assets/data/announcements.json";
    const CONTENT_REGISTRY_URL = "assets/data/content-registry.json";

    let records = [];
    let recordsById = {};
    let contentRegistry = [];
    let liveFeedState = "loading";

    const GLOBE_SVG = '<svg class="icon-globe" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>';

    function escapeHtml(str){
        const div = document.createElement("div");
        div.textContent = str == null ? "" : String(str);
        return div.innerHTML;
    }

    function visualDescription(record){
        return window.GPIRVisualContract ? {...window.GPIRVisualContract.describe(record), recordKey: window.GPIRVisualContract.recordKey(record)} : {
            template: "network",
            asset: "/assets/images/intelligence/templates/network.svg",
            version: "M44-VISUAL-2",
            basis: "DEFAULT_NETWORK"
        };
    }

    function flagMarkup(record){
        if(record.countryCode){
            return `<img class="flag-icon" src="assets/icons/flags/${record.countryCode}.svg" alt="" loading="lazy">`;
        }
        return GLOBE_SVG;
    }

    function formatDate(dateStr){
        if(!dateStr) return "Unavailable";
        const parts = dateStr.split("-");
        const months = ["January","February","March","April","May","June","July","August","September","October","November","December"];
        if(parts.length === 3){
            const [y,m,d] = parts;
            return `${parseInt(d,10)} ${months[parseInt(m,10)-1]} ${y}`;
        }
        if(parts.length === 2){
            const [y,m] = parts;
            return `${months[parseInt(m,10)-1]} ${y}`;
        }
        return dateStr;
    }

    function formatPublicationDateTime(record){
        const instant = window.GPIRAnnouncementLifecycle && window.GPIRAnnouncementLifecycle.publicationInstant(record);
        if(!instant) return formatDate(record.publishedDate);
        return `${instant.toLocaleString("en-GB", {
            day: "numeric", month: "long", year: "numeric",
            hour: "2-digit", minute: "2-digit", timeZone: "UTC"
        })} UTC`;
    }

    function recencyStatus(dateStr){
        if(!dateStr) return null;
        const parts = dateStr.split("-").map(n => parseInt(n,10));
        const published = parts.length === 3
            ? new Date(parts[0], parts[1]-1, parts[2])
            : parts.length === 2
                ? new Date(parts[0], parts[1]-1, 1)
                : new Date(parts[0], 0, 1);
        const days = Math.floor((Date.now() - published.getTime()) / 86400000);
        if(days <= 30) return "LIVE";
        if(days <= 365) return "RECENT";
        return "ARCHIVED";
    }

    function evaluateTrust(record){
        if(window.GPIRTrustEngine) return window.GPIRTrustEngine.evaluateSource(record);
        return { sourceStatus: "SOURCE_REQUIRES_VERIFICATION", confidence: "UNVERIFIED", reasons: ["TRUST_ENGINE_UNAVAILABLE"] };
    }

    // Published records remain available to Search, ASK GPIR and detail
    // retrieval forever. The 72-hour ticker window is a separate
    // presentation rule below; expiry never deletes intelligence.
    function publishedRecords(){
        return records
            .filter(r => {
                if(r.status !== "GPIR_CLASSIFIED") return false;
                if(r.lifecycleStatus === "DEVELOPING") return false;
                if(r.contentStatus === "CONTENT_UNDER_REVIEW") return false;
                return r.gpirPublicFeed || evaluateTrust(r).sourceStatus !== "SOURCE_BLOCKED";
            })
            .sort((a, b) => {
                const rank = categoryPriority(a) - categoryPriority(b);
                if(rank !== 0) return rank;
                return (b.publishedDate || "").localeCompare(a.publishedDate || "");
            });
    }

    function liveRecords(){
        const lifecycle = window.GPIRAnnouncementLifecycle;
        if(!lifecycle) return [];
        // Static announcements are historical intelligence, not a live-feed
        // fallback. Only the read-only public endpoint can populate this row.
        return lifecycle.prioritizeRelay(publishedRecords()
            .filter(record => record.gpirPublicFeed && tickerTier(record) && tickerTier(record) !== "HISTORICAL")
            .map(record => ({ ...record, publishedAt: record.sourcePublicationTimestamp })));
    }

    function tickerTier(record){
        const lifecycle = window.GPIRAnnouncementLifecycle;
        return lifecycle?.tickerFreshness(lifecycle.publicationInstant(record)?.toISOString());
    }

    function tickerTime(record){
        const instant = window.GPIRAnnouncementLifecycle && window.GPIRAnnouncementLifecycle.publicationInstant(record);
        return instant ? instant.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) : "--:--";
    }

    function tickerLocation(record){
        return String(record.countryCode || record.region || record.country || "UNSPECIFIED").toUpperCase();
    }

    // Ticker priority order, most to least urgent — new/unlisted
    // categories fall to the back rather than crowding out the ones
    // GPIR has explicitly prioritised.
    const CATEGORY_PRIORITY = [
        "Payment Suspension",
        "Regulatory",
        "AML / CFT",
        "Payment Infrastructure",
        "Cross-Border Payments",
        "Open Banking",
        "Digital Banking",
        "M&A",
        "Licensing",
        "Payments",
        "FinTech"
    ];

    function categoryPriority(record){
        const idx = CATEGORY_PRIORITY.indexOf(record.category);
        return idx === -1 ? CATEGORY_PRIORITY.length : idx;
    }

    let tickerResizeObserver;
    function renderTicker(){
        tickerResizeObserver?.disconnect();

        const track = document.getElementById("announcementTicker");

        if(!track) return;

        // One malformed record building its own card must not blank the
        // rest of the ticker -- skip that record rather than letting a
        // single throw abort the whole .map() before assignment.
        //
        // Only source-published announcements within the 72-hour relay window
        // may appear in the ticker. Expired records remain in the archive.
        const tickerRecords = liveRecords();
        if(!tickerRecords.length){
            track.classList.add("ticker-track--status");
            const message = liveFeedState === "failed"
                ? "Global Alerts are temporarily unavailable"
                : liveFeedState === "loading"
                    ? "Checking for current verified alerts…"
                    : "No verified alerts published in the last 72 hours";
            track.innerHTML = `<a class="ticker-empty" href="pages/intelligence/smart.html?period=30D">${escapeHtml(message)} · Open payments intelligence →</a>`;
            return;
        }
        track.classList.remove("ticker-track--status");
        const sequenceHTML = tickerRecords.map(record => {

            try{

                const tag = (record.category || "").split(" / ")[0];
                const isSuspension = record.category === "Payment Suspension";
                const publicationInstant = window.GPIRAnnouncementLifecycle && window.GPIRAnnouncementLifecycle.publicationInstant(record);
                const dateTime = publicationInstant ? publicationInstant.toISOString() : (record.publicationDate || record.publishedDate || "");

                // Static records retain their permanent detail URL. Public-feed
                // records may not have a generated page yet, so use the verified
                // original source as their non-JavaScript/new-tab destination;
                // an ordinary click still opens GPIR's in-page detail panel.
                const detailHref = record.gpirPublicFeed
                    ? record.source.url
                    : `pages/intelligence/${record.id}.html`;
                return `<a href="${escapeHtml(detailHref)}"${record.gpirPublicFeed ? ' target="_blank" rel="noopener noreferrer"' : ""} class="ticker-card ticker-card--compact${isSuspension ? " ticker-card--suspension" : ""}" data-intel-id="${escapeHtml(record.id)}">
                    <time datetime="${escapeHtml(dateTime)}">${escapeHtml(tickerTime(record))}</time>
                    <span class="ticker-country">${escapeHtml(tickerLocation(record))}</span>
                    <span class="ticker-headline">${escapeHtml(record.headline || record.tickerHeadline || record.title)}</span>
                    <span class="ticker-tag${isSuspension ? " ticker-tag--suspension" : ""}">${isSuspension ? "⚠ " : ""}${escapeHtml(tag)}</span>
                    <span class="ticker-lifecycle">${escapeHtml(window.GPIRAnnouncementLifecycle.TICKER_LABELS[tickerTier(record)])}</span>
                </a>`;

            } catch(err){
                console.error("[GPIR] failed to render ticker card for record " + (record && record.id) + ":", err);
                return "";
            }

        }).join("");

        track.innerHTML = `<span class="ticker-sequence">${sequenceHTML}</span>`;
        const primarySequence = track.querySelector(".ticker-sequence");
        const repeatedSequence = primarySequence.cloneNode(true);
        repeatedSequence.setAttribute("aria-hidden", "true");
        repeatedSequence.querySelectorAll("a").forEach(link => link.setAttribute("tabindex", "-1"));
        track.appendChild(repeatedSequence);

        const measureTicker = () => {
            const width = primarySequence.getBoundingClientRect().width;
            if(!width || !primarySequence.isConnected || !track.contains(primarySequence)) return;
            const viewport = track.parentElement.clientWidth;
            const required = Math.max(2, Math.ceil(viewport / width) + 2);
            while (track.children.length < required) {
                track.appendChild(repeatedSequence.cloneNode(true));
            }
            while (track.children.length > required) {
                track.lastElementChild.remove();
            }
            track.style.setProperty("--announcement-ticker-distance", `${width}px`);
            track.style.setProperty("--announcement-ticker-duration", `${Math.max(24, width / 42)}s`);
        };
        requestAnimationFrame(measureTicker);
        if("ResizeObserver" in window) {
            tickerResizeObserver = new ResizeObserver(measureTicker);
            tickerResizeObserver.observe(track.parentElement);
        }

        track.onclick = (e) => {
            const link = e.target.closest?.("[data-intel-id]");
            if (!link || !track.contains(link) || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            openDetail(link.getAttribute("data-intel-id"));
        };

    }

    const SOURCE_STATUS_META = {
        SOURCE_VERIFIED:              { icon: "✓", label: "Source Verified",              cls: "ok" },
        SOURCE_REQUIRES_VERIFICATION: { icon: "◷", label: "Source Requires Verification",  cls: "pending" },
        SOURCE_WARNING:                { icon: "⚠", label: "Source Warning",                cls: "warning" },
        SOURCE_BLOCKED:                { icon: "⛔", label: "Source Blocked",               cls: "blocked" }
    };

    const CONTENT_STATUS_META = {
        CONTENT_VERIFIED:     "Content: Evidence verified",
        SOURCE_VERIFIED:      "Content: Source verified",
        CONTENT_UNDER_REVIEW: "Content: Under Review"
    };

    const REPORT_REASONS = [
        "Suspicious link",
        "Possible scam",
        "Incorrect source",
        "Misleading information",
        "Broken link",
        "Duplicate",
        "Other"
    ];

    function buildSourceBlock(record, trust){

        if(trust.sourceStatus === "SOURCE_VERIFIED" || record.gpirPublicFeed){
            return `
                <div class="intel-source-block">
                    <dl class="intel-source-list">
                        ${record.organisation && record.organisation !== record.source.name ? `<dt>Organisation</dt><dd>${escapeHtml(record.organisation)}</dd>` : ""}
                        <dt>Source</dt><dd>${escapeHtml(record.source.name)}</dd>
                        <dt>Publication</dt><dd>${escapeHtml(record.source.publicationTitle)}</dd>
                        <dt>Published</dt><dd>${escapeHtml(formatPublicationDateTime(record))}</dd>
                        ${record.lastUpdated ? `<dt>Last Updated</dt><dd>${escapeHtml(formatDate(record.lastUpdated))}</dd>` : ""}
                        <dt>Retrieved</dt><dd>${escapeHtml(formatDate(record.retrievedDate))}</dd>${record.sourceVerifiedAt ? `<dt>Source verified</dt><dd>${escapeHtml(formatDate(record.sourceVerifiedAt))}</dd>` : ""}
                    </dl>
                    <a class="intel-source-link" href="${escapeHtml(record.source.url)}" target="_blank" rel="noopener noreferrer">Read Original Source →</a>
                </div>
            `;
        }

        if(trust.sourceStatus === "SOURCE_WARNING"){
            return `
                <div class="intel-source-block intel-source-block--warning">
                    <p class="intel-security-notice"><strong>Security Notice:</strong> GPIR could not confirm this link's destination matches the declared source (${escapeHtml((trust.reasons || []).join(", ").replace(/_/g," ").toLowerCase() || "unspecified")}). Please proceed only if you trust the destination.</p>
                    <button type="button" class="intel-reveal-source" data-record-id="${escapeHtml(record.id)}">Continue at your own risk →</button>
                </div>
            `;
        }

        if(trust.sourceStatus === "SOURCE_BLOCKED"){
            return `
                <div class="intel-source-block intel-source-block--blocked">
                    <p><strong>Source Link Blocked.</strong> GPIR has withheld this link because it was classified as a confirmed high-risk destination. No continue option is offered from GPIR for this source.</p>
                </div>
            `;
        }

        return `
            <div class="intel-source-block intel-source-block--pending">
                <p>A single authoritative primary source with a verifiable publication date has not yet been confirmed for this item. GPIR does not publish an original-source link until source verification is complete.</p>
            </div>
        `;

    }

    // Related intelligence is limited to explicit shared registry
    // relationships; absent an evidenced relationship, no link is shown.
    function relatedRecords(record){
        const byId = new Map(contentRegistry.map(item => [item.id, item]));
        const registryRecord = byId.get(`announcement:${record.id}`);
        if(!registryRecord) return [];
        const targets = new Set((registryRecord.relationships || [])
            .filter(relationship => relationship.type !== "ANNOUNCEMENT" && relationship.type !== "INTELLIGENCE")
            .map(relationship => relationship.target));
        return publishedRecords().filter(candidate => {
            if(candidate.id === record.id) return false;
            const candidateRegistryRecord = byId.get(`announcement:${candidate.id}`);
            return candidateRegistryRecord && (candidateRegistryRecord.relationships || []).some(relationship => targets.has(relationship.target));
        }).slice(0, 3);
    }

    function buildDetailMarkup(record){

        const trust = record.gpirPublicFeed ? {sourceStatus:"SOURCE_VERIFIED",confidence:"HIGH"} : evaluateTrust(record);
        const graphic = visualDescription(record);
        const statusMeta = SOURCE_STATUS_META[trust.sourceStatus] || SOURCE_STATUS_META.SOURCE_REQUIRES_VERIFICATION;
        const badges = `
            <span class="intel-badge intel-badge--status intel-badge--${statusMeta.cls}">${statusMeta.icon} ${escapeHtml(statusMeta.label)}</span>
            <span class="intel-badge intel-badge--confidence">Confidence: ${escapeHtml(trust.confidence)}</span>
            <span class="intel-badge intel-badge--content">${escapeHtml(CONTENT_STATUS_META[record.contentStatus] || "Content: Under Review")}</span>
            <span class="intel-badge intel-badge--lifecycle">${escapeHtml(window.GPIRAnnouncementLifecycle?.TICKER_LABELS[tickerTier(record)] || "HISTORICAL INTELLIGENCE")}</span>
        `;

        const sourceBlock = buildSourceBlock(record, trust);
        const location = [record.country, record.region && record.region !== record.country ? record.region : ""].filter(Boolean).join(" · ");

        const summaryBlock = record.summary ? `
            <h4 class="intel-summary-heading">GPIR Summary</h4>
            <p class="intel-summary">${escapeHtml(record.summary)}</p>
        ` : "";

        const whyBlock = record.whyItMatters ? `
            <div class="intel-why">
                <h4>Why It Matters</h4>
                <p>${escapeHtml(record.whyItMatters)}</p>
            </div>
        ` : "";

        const gpirButton = record.gpirMapping ? `
            <a class="intel-gpir-link" href="${escapeHtml(record.gpirMapping.href)}">${record.gpirPublicFeed ? "Open topic intelligence view" : "Explore Related GPIR Intelligence"} →</a>
        ` : "";

        const related = relatedRecords(record);
        const relatedBlock = related.length ? `
            <div class="intel-related">
                <h4>Related GPIR Intelligence</h4>
                <ul class="intel-related-list">
                    ${related.map(r => `<li><a href="pages/intelligence/${escapeHtml(r.id)}.html" class="intel-related-item" data-intel-id="${escapeHtml(r.id)}">${escapeHtml(r.country)} · ${escapeHtml(r.tickerHeadline || r.title)}</a></li>`).join("")}
                </ul>
            </div>
        ` : "";

        const reportBlock = `
            <div class="intel-report-block">
                <button type="button" class="intel-report-toggle" data-record-id="${escapeHtml(record.id)}">Report This Source →</button>
                <div class="intel-report-options" id="intel-report-options" hidden>
                    ${REPORT_REASONS.map(reason => `<a class="intel-report-reason" href="${window.GPIRTrustEngine ? escapeHtml(window.GPIRTrustEngine.buildReportMailto(record, reason)) : "#"}">${escapeHtml(reason)}</a>`).join("")}
                </div>
            </div>
        `;

        return `
            <div class="intel-detail-meta">
                <span class="intel-detail-flag">${flagMarkup(record)}</span>
                ${location ? `<span class="intel-detail-country">${escapeHtml(location)}</span>` : ""}
                <span class="intel-detail-category">${escapeHtml(record.category)}${record.subCategory ? " / " + escapeHtml(record.subCategory) : ""}</span>
            </div>
            <div class="intel-detail-brief" data-gpir-visual-template="${escapeHtml(graphic.template)}" data-gpir-visual-version="${escapeHtml(graphic.version)}" style="background:#10243e;color:#fff;border-radius:12px;padding:clamp(16px,4vw,28px);margin:12px 0;overflow-wrap:anywhere">\n                <p style="color:#e5c47b;font-size:12px;letter-spacing:.08em;margin:0 0 10px">GPIR · INTELLIGENCE BRIEF</p>\n                <img src="${escapeHtml(graphic.asset)}" data-gpir-visual-key="${escapeHtml(graphic.recordKey || "")}" alt="" aria-hidden="true" loading="lazy" decoding="async" style="display:block;width:clamp(180px,45%,480px);height:auto;margin:0 0 12px auto">
                <h2 class="intel-detail-title" style="color:#fff;margin:0">${escapeHtml(record.title)}</h2>\n                <p style="color:#e2e8f0;margin:12px 0 0">${escapeHtml(record.source?.name || "")} · ${escapeHtml(formatDate(record.publishedDate))}</p>\n            </div>
            <div class="intel-badges">${badges}</div>
            ${summaryBlock}
            ${whyBlock}
            ${sourceBlock}
            ${gpirButton}
            ${relatedBlock}
            ${reportBlock}
            <p class="intel-disclaimer">GPIR checks source domains against a maintained registry and basic domain-pattern checks — this is a source-verification status, not a guarantee of safety. Always use judgment before entering any information on an external site. GPIR will never ask you for passwords, OTPs, card details or wallet credentials.</p>
        `;

    }

    function wireDetailInteractions(record){

        const body = document.getElementById("intel-panel-body");

        if(!body) return;

        const revealBtn = body.querySelector(".intel-reveal-source");
        if(revealBtn){
            revealBtn.addEventListener("click", () => {
                const trust = evaluateTrust(record);
                const block = revealBtn.closest(".intel-source-block");
                block.innerHTML = `
                    <p class="intel-security-notice">Destination: <code>${escapeHtml(record.source.url)}</code></p>
                    <a class="intel-source-link" href="${escapeHtml(record.source.url)}" target="_blank" rel="noopener noreferrer">Open this link anyway →</a>
                `;
            });
        }

        const reportToggle = body.querySelector(".intel-report-toggle");
        if(reportToggle){
            reportToggle.addEventListener("click", () => {
                const options = body.querySelector(".intel-report-options");
                if(options) options.hidden = !options.hidden;
            });
        }

        body.querySelectorAll(".intel-related-item").forEach(link => {
            link.addEventListener("click", (e) => {
                if(e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                openDetail(link.getAttribute("data-intel-id"));
            });
        });

    }

    function openDetail(id){

        const record = recordsById[id];

        if(!record) return;

        const overlay = document.getElementById("intel-overlay");
        const body = document.getElementById("intel-panel-body");

        if(!overlay || !body) return;

        body.innerHTML = buildDetailMarkup(record);
        if (record.gpirPublicFeed && window.GPIRAnnouncementLifecycle?.isLive(record, new Date())) {
            const image = body.querySelector("img[data-gpir-visual-key]");
            if (image) window.GPIRVisualContract?.registerGovernedRecord?.(image, record.visualEvidence);
        }
        wireDetailInteractions(record);

        const searchOverlay = document.getElementById("search-overlay");
        if(searchOverlay) searchOverlay.classList.remove("is-open");

        overlay.classList.add("is-open");
        overlay.setAttribute("aria-hidden", "false");

        document.addEventListener("keydown", onDetailKeydown);

    }

    function closeDetail(){

        const overlay = document.getElementById("intel-overlay");

        if(!overlay) return;

        overlay.classList.remove("is-open");
        overlay.setAttribute("aria-hidden", "true");

        document.removeEventListener("keydown", onDetailKeydown);

    }

    function onDetailKeydown(e){
        if(e.key === "Escape") closeDetail();
    }

    function initializeDetailPanel(){

        const overlay = document.getElementById("intel-overlay");

        if(!overlay) return;

        overlay.querySelectorAll("[data-intel-close]").forEach(el => {
            el.addEventListener("click", closeDetail);
        });

    }

    // Production read-only feed; static archive remains separately available.
    const LIVE_FEED_URL = "https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-public-intelligence?view=relay";
    function cleanText(value){
        return typeof value === "string" ? value.trim() : "";
    }
    function verifiedSourceUrl(value){
        try{
            const url = new URL(value);
            return url.protocol === "https:" && !url.username && !url.password && Boolean(url.hostname) ? url.href : "";
        } catch(_err){
            return "";
        }
    }
    function normalizeLiveFeed(data){
        if (data.status !== "OK" || data.view !== "relay" || ![12, 72].includes(data.windowHours) || !Array.isArray(data.items)) {
            throw new Error("Invalid governed alerts response");
        }
        return data.items.map(item => {
            if(!item || (item.publicationStatus && item.publicationStatus !== "approved")) return null;
            if(item.tickerEligible !== true || (data.windowHours === 12 && item.displayLifecycleStatus !== "LIVE") || item.dataClass) return null;
            const id = cleanText(item.id);
            const headline = cleanText(item.headline || item.title);
            const summary = cleanText(item.summary);
            const category = cleanText(item.category);
            const sourceName = cleanText(item.source?.name);
            const sourceUrl = verifiedSourceUrl(item.source?.url);
            if(!id || !headline || !summary || !category || !sourceName || !sourceUrl || !item.publishedAt) return null;
            const timestamp = new Date(item.publishedAt);
            if(Number.isNaN(timestamp.getTime())) return null;
            return {
                id,
                title: headline,
                headline,
                summary,
                publishedDate: timestamp.toISOString().slice(0,10),
                sourcePublicationTimestamp: timestamp.toISOString(),
                category,
                country: cleanText(item.country),
                countryCode: cleanText(item.countryCode),
                region: cleanText(item.region),
                status: "GPIR_CLASSIFIED", contentStatus: Object.prototype.hasOwnProperty.call(CONTENT_STATUS_META, item.contentStatus) ? item.contentStatus : "CONTENT_UNDER_REVIEW",
                retrievedDate: cleanText(item.retrievedDate || item.retrievedAt),
                sourceVerifiedAt: cleanText(item.sourceVerifiedAt),
                subCategory: cleanText(item.subcategory),
                whyItMatters: cleanText(item.whyItMatters),
                source: { name: sourceName, publicationTitle: sourceName, url: sourceUrl },
                sourceOrgId: null,
                eventId: cleanText(item.eventId),
                supportingSources: (item.supportingSources || []).flatMap(source => {
                    const url = verifiedSourceUrl(source?.url);
                    const name = cleanText(source?.name);
                    return url && name ? [{ name, url }] : [];
                }),
                gpirMapping: { href: `pages/intelligence/smart.html?alert=${encodeURIComponent(id)}` },
                visualEvidence: item,
                gpirPublicFeed: true
            };
        }).filter(Boolean);
    }
    // Keep the public ribbon synchronized while a reader leaves the homepage open.
    // This is a read-only refresh of the existing governed 72-hour API, not a
    // publisher or a replacement for the server-side ingestion schedule.
    const LIVE_FEED_REFRESH_MS = 10 * 60 * 1000;
    let liveFeedInFlight = false;
    function refreshLiveFeed(){
        if(liveFeedInFlight || document.visibilityState === "hidden") return;
        liveFeedInFlight = true;
        return loadLiveFeed().finally(() => { liveFeedInFlight = false; });
    }
    function loadLiveFeed(){
        return fetch(LIVE_FEED_URL, {cache:"no-store"})
            .then(response => { if(!response.ok) throw new Error("public alerts unavailable"); return response.json(); })
            .then(data => {
                const fresh = normalizeLiveFeed(data);
                liveFeedState = "ready";
                // The API applies the source-registry domain check; the
                // browser's static trust registry may not yet contain every
                // globally registered institution. Preserve the server
                // approval and never use the static feed as live fallback.
                records = records.filter(record => !record.gpirPublicFeed).concat(fresh);
                fresh.forEach(record => { recordsById[record.id] = record; });
                renderTicker();
            }).catch(() => {
                // Fail closed: do not present historical records as live.
                liveFeedState = "failed";
                renderTicker();
            });
    }

    function load(){

        const dataReady = Promise.all([
            fetch(DATA_URL).then(r => { if(!r.ok) throw new Error("announcements fetch failed"); return r.json(); }),
            fetch(CONTENT_REGISTRY_URL).then(r => { if(!r.ok) throw new Error("content registry fetch failed"); return r.json(); }).catch(() => ({ records: [] }))
        ])
            .then(([data, registryData]) => {
                const live = records.filter(record => record.gpirPublicFeed);
                records = (data.records || []).filter(r => r && r.id).concat(live);
                recordsById = {};
                records.forEach(r => { recordsById[r.id] = r; });
                contentRegistry = registryData.records || [];
            })
            .catch(() => {
                // A failed feed must not break the rest of the page — the ticker
                // section simply stays empty rather than showing broken content.
            });

        // The public relay can start while the static repository loads.
        // Keep either response when the other finishes later.
        renderTicker();
        initializeDetailPanel();
        const liveReady = refreshLiveFeed();
        window.setInterval(refreshLiveFeed, LIVE_FEED_REFRESH_MS);
        document.addEventListener("visibilitychange", () => {
            if(document.visibilityState === "visible") refreshLiveFeed();
        });

        return Promise.all([dataReady, liveReady]).then(() => {
            document.dispatchEvent(new CustomEvent("gpir:announcementsready", { detail: { records: publishedRecords() } }));

        });

    }

    window.GPIRAnnouncements = {
        openDetail,
        closeDetail,
        getRecords: () => publishedRecords(),
        getLiveRecords: () => liveRecords(),
        getAllRecords: () => records.slice(),
        getRecordById: (id) => recordsById[id] || null,
        evaluateTrust
    };

    if(document.readyState === "loading"){
        document.addEventListener("DOMContentLoaded", load);
    } else {
        load();
    }

})();
