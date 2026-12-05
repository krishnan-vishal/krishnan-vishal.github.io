import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { renderVisualTemplate } from './m44-visual-renderer.mjs';

const fontPath = process.env.GPIR_RENDER_FONT;
if (!fontPath) throw new Error('Local font required');

const fonts = [{
    name: 'Noto Sans',
    data: await readFile(fontPath),
    weight: 400,
    style: 'normal'
}];

const target = new URL(
    '../../../assets/images/intelligence/templates/',
    import.meta.url
);

await mkdir(target, { recursive: true });

const categories = {
    risk: 'Fraud and cybersecurity',
    regulation: 'Payments licensing',
    currency: 'Stablecoins',
    commercial: 'B2B payments',
    network: 'Cross-border payments'
};

for (const [key, category] of Object.entries(categories)) {
    const svg = await renderVisualTemplate(category, fonts);

    if (!svg.startsWith('<svg') || !svg.includes('</svg>')) {
        throw new Error('Invalid SVG: ' + key);
    }

    if (/<script|<foreignObject|onload\s*=/i.test(svg)) {
        throw new Error('Unsafe SVG: ' + key);
    }

    await writeFile(new URL(key + '.svg', target), svg);
    console.log('SATORI_RENDERED:', key);
}