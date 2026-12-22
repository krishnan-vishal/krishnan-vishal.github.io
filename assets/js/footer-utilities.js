/*=====================================================
  FOOTER UTILITIES
  Currency preference control. Language is handled by
  assets/js/i18n.js — this file just wires the <select> to it.
======================================================*/

document.addEventListener("DOMContentLoaded", () => {

    initializeCurrencySelect();

    initializeLanguageSelect();

    initializeTrustCentreLink();

    initializeTrustAssuranceSection();

});

function initializeCurrencySelect(){

    const select = document.getElementById("footer-currency-select");

    if(!select) return;

    let stored = "USD";

    try{
        stored = localStorage.getItem("gpir-currency") || "USD";
    } catch(e){}

    select.value = stored;

    select.addEventListener("change", () => {

        const code = select.value;

        try{
            localStorage.setItem("gpir-currency", code);
        } catch(e){}

        if(typeof setFxBaseCurrency === "function"){
            setFxBaseCurrency(code);
        }

    });

}

function initializeLanguageSelect(){

    const select = document.getElementById("footer-language-select");

    if(!select) return;

    const applyStoredValue = () => {
        if(window.GPIRI18n) select.value = window.GPIRI18n.currentLanguage();
    };

    applyStoredValue();

    select.addEventListener("change", () => {
        if(window.GPIRI18n) window.GPIRI18n.setLanguage(select.value);
    });

    // If i18n.js finishes its own async init after this ran, or another
    // tab changes the language, keep the dropdown in sync.
    document.addEventListener("gpir:languagechange", (e) => {
        if(e.detail && e.detail.lang) select.value = e.detail.lang;
    });

}

function initializeTrustCentreLink(){

    const links = document.querySelector(".footer-legal-links");

    if(!links || links.querySelector('a[href="/pages/trust/"]')) return;

    const link = document.createElement("a");
    link.href = "/pages/trust/";
    link.textContent = "Trust Centre";
    links.append(link);

}

function initializeTrustAssuranceSection(){

    const utility = document.querySelector("#footer .footer-utility");

    if(!utility || utility.querySelector("#footer-trust-assurance")) return;

    const section = document.createElement("section");
    section.className = "footer-trust-assurance";
    section.id = "footer-trust-assurance";
    section.setAttribute("aria-labelledby", "footer-trust-assurance-title");

    const heading = document.createElement("h3");
    heading.id = "footer-trust-assurance-title";
    heading.textContent = "International Trust & Assurance";
    section.append(heading);

    const links = document.createElement("div");
    links.className = "footer-trust-links";

    const assuranceItems = [
        {
            href: "/pages/trust/#alignment-heading",
            mark: "ISO",
            label: "ISO standards alignment",
            title: "Standards alignment",
        },
        {
            href: "/pages/trust/#data-heading",
            mark: "GDPR",
            label: "GDPR privacy review",
            title: "Privacy review",
        },
        {
            href: "https://scorecard.dev/viewer/?uri=github.com/krishnan-vishal/krishnan-vishal.github.io",
            label: "View OpenSSF Scorecard assessment",
            title: "OpenSSF Scorecard",
            badge: "https://api.scorecard.dev/projects/github.com/krishnan-vishal/krishnan-vishal.github.io/badge",
        },
    ];

    for(const item of assuranceItems){
        const link = document.createElement("a");
        link.href = item.href;
        link.className = "footer-trust-link";
        link.setAttribute("aria-label", item.label);
        if(!item.mark && !item.badge) link.classList.add("footer-trust-link-status");

        if(item.mark){
            const mark = document.createElement("span");
            mark.className = "footer-trust-mark";
            mark.setAttribute("aria-hidden", "true");
            mark.textContent = item.mark;
            link.append(mark);
        }

        const title = document.createElement("span");
        title.className = "footer-trust-title";
        title.textContent = item.title;

        link.append(title);
        if(item.badge){
            const badge = document.createElement("img");
            badge.className = "footer-trust-scorecard-badge";
            badge.src = item.badge;
            badge.alt = "OpenSSF Scorecard assessment badge";
            badge.width = 120;
            badge.height = 24;
            badge.loading = "lazy";
            badge.referrerPolicy = "no-referrer";
            link.append(badge);
        }
        links.append(link);
    }

    section.append(links);

    const evidenceLink = document.createElement("a");
    evidenceLink.className = "footer-trust-evidence";
    evidenceLink.href = "/pages/trust/";
    evidenceLink.textContent = "Evidence";
    evidenceLink.setAttribute("aria-label", "View International Trust Centre evidence");
    section.append(evidenceLink);

    const backToTop = utility.querySelector(".back-top");
    utility.insertBefore(section, backToTop);

}
