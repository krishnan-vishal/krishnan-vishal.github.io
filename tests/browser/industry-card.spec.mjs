import { test, expect } from '@playwright/test';

test('Industry Intelligence Card presents cited records and stays usable on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/pages/intelligence/industry.html');

    await expect(page.getByRole('heading', { name: 'Payments Industry Intelligence' })).toBeVisible();
    await expect(page.locator('[data-industry-record]').first()).toBeVisible();
    await expect(page.locator('[data-industry-record]').first().getByRole('link', { name: /^Source:/ })).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(page.getByRole('link', { name: 'Open the GPIR Glossary Index' })).toHaveAttribute('href', '../research/global-payments-landscape.html');

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByRole('heading', { name: 'Payments Industry Intelligence' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

    await page.goto('/');
    const directoryMenu = page.locator('#main-nav .mega-col--headed').filter({ hasText: 'Directory' });
    const industry = directoryMenu.locator('li').filter({ has: page.locator('a[href="/pages/intelligence/industry.html"]') });
    const participants = directoryMenu.locator('li').filter({ has: page.locator('a[href="/industry-participant-analysis-banks-fintechs-networks-wallets-gpir-research-fintechoisis/"]') });
    await expect(industry).toHaveCount(1);
    await expect(participants).toHaveCount(1);
    const sameList = await industry.evaluate((element, selector) =>
        element.parentElement === document.querySelector(selector)?.closest('li')?.parentElement,
    'a[href="/industry-participant-analysis-banks-fintechs-networks-wallets-gpir-research-fintechoisis/"]');
    expect(sameList).toBe(true);
});
