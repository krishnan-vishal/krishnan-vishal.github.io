(function (root) {
    "use strict";

    function selectTemplate(category) {
        const value = String(category || "").toLowerCase();

        if (/fraud|cyber|risk/.test(value)) return "risk";
        if (/regulat|licen|compliance/.test(value)) return "regulation";
        if (/stablecoin|digital currenc|cbdc/.test(value)) return "currency";
        if (/corporate|b2b|commercial|deal/.test(value)) return "commercial";

        return "network";
    }

    function describe(category) {
        const template = selectTemplate(category);

        return Object.freeze({
            template,
            asset: "/assets/images/intelligence/templates/" + template + ".svg",
            evidenceType: "CONCEPTUAL",
            version: "M44-VISUAL-1"
        });
    }

    root.GPIRVisualContract = Object.freeze({
        selectTemplate,
        describe
    });

})(globalThis);