import { test, expect } from '@playwright/test';

test('GPIR protected homepage remains operational', async ({ page }) => {
    const response = await page.goto('/', {
        waitUntil: 'domcontentloaded'
    });

    expect(response.status()).toBe(200);

    await expect(page.locator('header.header')).toBeVisible();
    await expect(page.locator('#footer')).toBeAttached();
    await expect(page.locator('#main-nav')).toBeAttached();
    await expect(page.locator('#announcementTicker')).toBeAttached();

    await expect(
        page.locator('script[src*="gpir-satori-smart-cards.js"]')
    ).toHaveCount(0);

    await page.waitForLoadState('load');

    await expect(
        page.getByText('Active Satori Smart Cards', { exact: true })
    ).toHaveCount(0);

    const header = await page.locator('header.header').boundingBox();

    expect(header).not.toBeNull();
    expect(header.y).toBeLessThan(300);
});

test('Global Alerts relay preserves the governed window', async ({ request }) => {
    const response = await request.get(
        'https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-public-intelligence?view=relay'
    );

    expect(response.ok()).toBeTruthy();

    const data = await response.json();

    expect(data.status).toBe('OK');
    expect([12, 72]).toContain(data.windowHours);
    if (data.windowHours === 72) {
        expect(data.items.every(item => ['LIVE', 'RECENT', 'LATEST_VERIFIED'].includes(item.freshness))).toBeTruthy();
    }
    expect(Array.isArray(data.items)).toBeTruthy();
    expect(data.total).toBeGreaterThanOrEqual(0);
});

test('Historical intelligence repository remains accessible', async ({ request }) => {
    const response = await request.get(
        'https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-public-intelligence?scope=history&limit=1'
    );

    expect(response.ok()).toBeTruthy();

    const data = await response.json();

    expect(data.status).toBe('OK');
    expect(data.total).toBeGreaterThanOrEqual(7214);
    expect(data.records.length).toBeGreaterThan(0);
});


test('Intelligence archive excludes ungoverned supplementary cards', async ({ page }) => {
    const response = await page.goto('/pages/intelligence/', { waitUntil: 'domcontentloaded' });
    expect(response.status()).toBe(200);
    await expect(page.locator('#latest-12-hours')).toBeAttached();
    await expect(page.locator('[data-archive]')).toBeAttached();
    await expect(page.locator('script[src*="gpir-satori-smart-cards.js"]')).toHaveCount(0);
    await expect(page.locator('#gpir-satori-relay-panel')).toHaveCount(0);
    await expect(page.locator('script[src*="supabase-archive.js"]')).toBeAttached();
    await expect(page.locator('script[src*="gpir-visual-contract.js"]')).toBeAttached();
});
