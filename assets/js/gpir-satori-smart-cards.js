(function () {
  const GPIR_SMART_CONFIG = {
    backupJsonUrl: "/backup-alerts.json",
    liveWindowHours: 72
  };

  const DOMAIN_ACCENTS = {
    "Cross-Border & Remittances": { color: "#0f766e", bg: "#f0fdfa", code: "NET-XB" },
    "Licensing & Regulatory": { color: "#1d4ed8", bg: "#eff6ff", code: "REG-GOV" },
    "Emerging Tech & Digital Assets": { color: "#6d28d9", bg: "#f5f3ff", code: "TECH-DA" },
    "Payments & Fintech Infrastructure": { color: "#b45309", bg: "#fffbeb", code: "INFRA-PAY" }
  };

  function escapeHTML(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeUrl(url) {
    try {
      const parsed = new URL(url);
      return (parsed.protocol === "https:" || parsed.protocol === "http:") ? parsed.href : "#";
    } catch (_) {
      return "#";
    }
  }

  function injectSatoriCardStyles() {
    if (document.getElementById("gpir-satori-card-styles")) return;
    const style = document.createElement("style");
    style.id = "gpir-satori-card-styles";
    style.textContent = `
      .gpir-satori-panel { margin: 1.5rem auto; max-width: 1280px; padding: 1.5rem; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 16px; }
      .gpir-satori-header { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 1rem; margin-bottom: 1rem; }
      .gpir-satori-title { font-size: 1.2rem; font-weight: 800; color: #0f172a; margin: 0; }
      .gpir-satori-meta { font-size: 0.8rem; font-weight: 600; color: #0f766e; background: #f0fdfa; padding: 0.25rem 0.65rem; border-radius: 999px; border: 1px solid #99f6e4; }
      .gpir-satori-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 1.25rem; margin-top: 1rem; }
      .gpir-satori-card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 1.25rem; display: flex; flex-direction: column; justify-content: space-between; box-shadow: 0 2px 8px rgba(15, 23, 42, 0.04); transition: transform 0.18s ease, box-shadow 0.18s ease; }
      .gpir-satori-card:hover { transform: translateY(-2px); box-shadow: 0 8px 20px rgba(15, 23, 42, 0.08); }
      .gpir-sc-top { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap; margin-bottom: 0.75rem; }
      .gpir-sc-region { font-size: 0.72rem; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; padding: 0.25rem 0.6rem; border-radius: 999px; background: #0f172a; color: #f8fafc; }
      .gpir-sc-cat { font-size: 0.72rem; font-weight: 600; padding: 0.25rem 0.6rem; border-radius: 6px; }
      .gpir-sc-headline { font-size: 1.05rem; font-weight: 700; color: #0f172a; line-height: 1.4; margin: 0 0 0.6rem 0; }
      .gpir-sc-summary { font-size: 0.88rem; color: #475569; line-height: 1.55; margin: 0 0 1rem 0; }
      .gpir-sc-tags { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-bottom: 1rem; }
      .gpir-sc-tag { font-size: 0.7rem; font-weight: 600; color: #334155; background: #f1f5f9; border: 1px solid #cbd5e1; padding: 0.18rem 0.5rem; border-radius: 4px; }
      .gpir-sc-footer { border-top: 1px solid #f1f5f9; padding-top: 0.75rem; display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; font-size: 0.78rem; }
      .gpir-sc-badge-valid { color: #15803d; background: #dcfce7; font-weight: 700; padding: 0.2rem 0.5rem; border-radius: 4px; }
      .gpir-sc-badge-dev { color: #b45309; background: #fef3c7; font-weight: 600; padding: 0.2rem 0.5rem; border-radius: 4px; }
      .gpir-sc-link { color: #0284c7; font-weight: 600; text-decoration: none; }
      .gpir-sc-link:hover { text-decoration: underline; }
      .gpir-top-marquee { display: flex; gap: 2.5rem; white-space: nowrap; animation: gpirTickerScroll 55s linear infinite; padding: 0.25rem 0; }
      .gpir-top-marquee:hover { animation-play-state: paused; }
      .gpir-top-item { color: #f8fafc; font-size: 0.82rem; text-decoration: none; display: inline-flex; align-items: center; gap: 0.45rem; }
      .gpir-top-item:hover { color: #fbbf24; }
      .gpir-top-pill { background: #d97706; color: #ffffff; font-weight: 700; font-size: 0.68rem; padding: 0.1rem 0.4rem; border-radius: 4px; }
      @keyframes gpirTickerScroll { 0% { transform: translateX(0); } 100% { transform: translateX(-50%); } }
    `;
    document.head.appendChild(style);
  }

  function renderSmartCardHTML(item) {
    const accent = DOMAIN_ACCENTS[item.category] || { color: "#334155", bg: "#f8fafc", code: "GPIR" };
    const isValidated = (item.summary || "").includes("[VALIDATED]") || /RBI|BIS|Federal Reserve|ECB|MAS|Banco Central/i.test(item.source_name || "");
    const cleanSummary = escapeHTML((item.summary || "").replace(/^\[(VALIDATED|DEVELOPING)[^\]]*\]\s*/i, ""));
    const tags = (item.matched_keywords || []).map(k => `<span class="gpir-sc-tag">${escapeHTML(k)}</span>`).join("");
    const dateStr = item.published_at ? new Date(item.published_at).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "Recent";

    return `
      <article class="gpir-satori-card" data-region="${escapeHTML(item.region || "GLOBAL")}" data-category="${escapeHTML(item.category || "Payments")}">
        <div>
          <div class="gpir-sc-top">
            <span class="gpir-sc-region">${escapeHTML(item.region || "GLOBAL")}</span>
            <span class="gpir-sc-cat" style="color:${accent.color};background:${accent.bg};">${escapeHTML(accent.code)} · ${escapeHTML(item.category || "Payments")}</span>
          </div>
          <h3 class="gpir-sc-headline">${escapeHTML(item.headline)}</h3>
          <p class="gpir-sc-summary">${cleanSummary || "Institutional payment ecosystem development tracked by GPIR Global Intelligence Relay."}</p>
          <div class="gpir-sc-tags">${tags}</div>
        </div>
        <div class="gpir-sc-footer">
          <span class="${isValidated ? "gpir-sc-badge-valid" : "gpir-sc-badge-dev"}">${isValidated ? "✓ Validated" : "● Live Feed"} · ${escapeHTML(item.source_name)} (${escapeHTML(dateStr)})</span>
          <a class="gpir-sc-link" href="${safeUrl(item.source_url)}" target="_blank" rel="noopener noreferrer">Source →</a>
        </div>
      </article>
    `;
  }

  function applyTopTicker(ticker, alerts) {
    if (!ticker || !alerts.length || ticker.querySelector(".gpir-top-marquee")) return;
    const itemsHTML = alerts.slice(0, 15).map(a =>
      `<a class="gpir-top-item" href="/pages/intelligence/index.html#gpir-satori-relay-panel"><span class="gpir-top-pill">${escapeHTML(a.region || "GLOBAL")}</span><span>${escapeHTML(a.headline)}</span><span style="opacity:0.7;">(${escapeHTML(a.source_name)})</span></a>`
    ).join("");
    ticker.innerHTML = `<div class="gpir-top-marquee">${itemsHTML}${itemsHTML}</div>`;
  }

  function populateTopGlobalAlertsTicker(alerts) {
    const ticker = document.getElementById("announcementTicker");
    if (!ticker || !alerts.length) return;
    applyTopTicker(ticker, alerts);
    const observer = new MutationObserver(() => {
      if (!ticker.querySelector(".gpir-top-marquee")) {
        applyTopTicker(ticker, alerts);
      }
    });
    observer.observe(ticker, { childList: true, subtree: true });
  }

  async function initGpirSatoriCards() {
    injectSatoriCardStyles();
    const res = await fetch(GPIR_SMART_CONFIG.backupJsonUrl);
    if (!res.ok) return;
    const alerts = await res.json();
    if (!Array.isArray(alerts) || alerts.length === 0) return;

    const now = Date.now();
    const cutoffMs = GPIR_SMART_CONFIG.liveWindowHours * 3600 * 1000;
    const liveAlerts = alerts.filter(a => {
      if (!a.published_at) return false;
      const ageMs = now - new Date(a.published_at).getTime();
      return ageMs >= 0 && ageMs <= cutoffMs;
    });
    const archivedAlerts = alerts.filter(a => {
      if (!a.published_at) return true;
      const ageMs = now - new Date(a.published_at).getTime();
      return ageMs > cutoffMs;
    });

    populateTopGlobalAlertsTicker(liveAlerts.length > 0 ? liveAlerts : alerts);

    const anchor = document.querySelector("main") || document.body;
    if (!anchor || document.getElementById("gpir-satori-relay-panel")) return;

    const panel = document.createElement("section");
    panel.id = "gpir-satori-relay-panel";
    panel.className = "gpir-satori-panel";
    panel.setAttribute("aria-label", "GPIR Real-Time Intelligence Smart Cards");

    const liveSectionHTML = liveAlerts.length > 0
      ? `<div class="gpir-satori-header"><h2 class="gpir-satori-title">Global Search Augmented Relay (Latest 72 Hours)</h2><span class="gpir-satori-meta">${liveAlerts.length} Active Satori Smart Cards</span></div><div class="gpir-satori-grid">${liveAlerts.slice(0, 12).map(renderSmartCardHTML).join("")}</div>`
      : `<div class="gpir-satori-header"><h2 class="gpir-satori-title">Global Search Augmented Relay</h2><span class="gpir-satori-meta">0 items within 72h window</span></div>`;

    const archiveSectionHTML = archivedAlerts.length > 0
      ? `<div class="gpir-satori-header" style="margin-top:2rem;"><h2 class="gpir-satori-title">Augmented Relay Archive</h2><span class="gpir-satori-meta">${archivedAlerts.length} Archived Smart Cards</span></div><div class="gpir-satori-grid">${archivedAlerts.slice(0, 24).map(renderSmartCardHTML).join("")}</div>`
      : "";

    panel.innerHTML = liveSectionHTML + archiveSectionHTML;

    const currentAlertsCard = Array.from(document.querySelectorAll("section, div")).find(el =>
      el.textContent && el.textContent.includes("Current Alerts") && el.textContent.includes("Latest 12 hours") && el.children.length <= 4
    );
    if (currentAlertsCard && currentAlertsCard.parentNode) {
      currentAlertsCard.parentNode.insertBefore(panel, currentAlertsCard.nextSibling);
    } else {
      anchor.prepend(panel);
    }
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initGpirSatoriCards);
  } else {
    initGpirSatoriCards();
  }
})();

  

