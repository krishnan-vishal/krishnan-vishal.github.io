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
            title: "ISO standards alignment",
            status: "Evidence mapping; no independent certification claimed",
        },
        {
            href: "/pages/trust/#data-heading",
            title: "GDPR privacy assurance",
            status: "Privacy and jurisdiction review remains pending",
        },
        {
            href: "/pages/trust/#security-heading",
            title: "OpenSSF Scorecard",
            status: "Private assessment complete; public result and badge await authorization",
        },
    ];

    for(const item of assuranceItems){
        const link = document.createElement("a");
        link.href = item.href;

        const title = document.createElement("span");
        title.className = "footer-trust-title";
        title.textContent = item.title;

        const status = document.createElement("span");
        status.className = "footer-trust-status";
        status.textContent = item.status;

        link.append(title, status);
        links.append(link);
    }

    section.append(links);

    const backToTop = utility.querySelector(".back-top");
    utility.insertBefore(section, backToTop);

}
