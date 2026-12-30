// Preserve the existing source-network route; the institutional view shares its
// reader account shell, not its preview data or entitlement.
if (new URLSearchParams(location.search).get('view') === 'industry') {
    await import('./gpir-industry-directory.mjs');
} else {
    await import('./gpir-fintech-source-network.mjs?v=20261123access');
}
