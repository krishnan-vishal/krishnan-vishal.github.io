import { expect, test } from '@playwright/test';

const publishedFixture = () => ({
    schemaVersion: '1.0',
    records: [{
        id: 'fixture-employer:ROLE-TEST',
        dedupeKey: 'fixture-employer:ROLE-TEST',
        title: 'Synthetic QA role',
        employer: 'Fixture Bank',
        location: 'London',
        region: 'EUROPE',
        countryCode: 'GB',
        hiringCountryCode: 'GB',
        experienceYears: 2,
        roleFamily: 'BANKING_PAYMENTS',
        vertical: 'Payments',
        workMode: 'HYBRID',
        employmentType: 'FULL_TIME',
        summary: 'Synthetic browser fixture only; never a public vacancy.',
        skills: ['SQL'],
        compensation: 'Fixture only',
        visa: '',
        relocation: '',
        deadline: null,
        source: {
            sourceId: 'fixture-employer',
            url: 'https://jobs.example.test/ROLE-TEST',
            publisher: 'Synthetic fixture',
            evidence: 'Browser test fixture',
            validatedAt: new Date().toISOString().slice(0, 10)
        },
        firmCountryEvidence: {
            url: 'https://jobs.example.test/employer',
            checkedAt: new Date().toISOString().slice(0, 10)
        },
        applicationUrl: 'https://apply.example.test/ROLE-TEST',
        status: 'ACTIVE',
        firstPublishedAt: new Date().toISOString(),
        lastVerifiedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 10 * 86400000).toISOString()
    }]
});

test('Repository menu exposes Open Positions as a sibling destination', async ({ page }) => {
    await page.goto('/');
    const menu = page.locator('#main-nav .mega-col--headed').filter({ hasText: 'Directory' });
    const experts = menu.locator('li').filter({ has: page.locator('a[href="/pages/intelligence/domain-experts.html"]') });
    const positions = menu.locator('li').filter({ has: page.locator('a[href="/pages/repository/open-positions.html"]') });
    await expect(experts).toHaveCount(1);
    await expect(positions).toHaveCount(1);
    const sameList = await experts.evaluate((element, selector) =>
        element.parentElement === document.querySelector(selector)?.closest('li')?.parentElement,
    'a[href="/pages/repository/open-positions.html"]');
    expect(sameList).toBe(true);
    await expect(positions.locator('a')).toHaveAttribute('href', '/pages/repository/open-positions.html');
});

test('Career Atlas jointly filters and renders explicitly labeled, accessible opportunity cards', async ({ page }) => {
    await page.route('**/functions/v1/gpir-source-directory?catalog=open-positions', route =>
        route.fulfill({ contentType: 'application/json', headers: {'access-control-allow-origin':'*','access-control-allow-headers':'apikey'}, body: JSON.stringify(publishedFixture()) }));
    await page.route('**/assets/data/fx/country-currency-registry.json', route =>
        route.fulfill({ contentType: 'application/json', body: JSON.stringify({
            countries: [{ country: 'United Kingdom', countryCode: 'GB', region: 'EUROPE' }]
        }) }));
    await page.goto('/pages/repository/open-positions.html');
    await expect(page.locator('#op-total')).toHaveText('1');
    await page.locator('.op-region').filter({ hasText: 'EUROPE' }).locator(':scope > summary').click();
    await page.locator('.op-country').filter({ hasText: 'United Kingdom' }).locator(':scope > summary').click();
    await expect(page.getByRole('heading', { name: 'Synthetic QA role' })).toBeVisible();
    await expect(page.getByText('Hiring organization · United Kingdom')).toBeVisible();
    await expect(page.locator('.op-firm-country img')).toHaveAttribute('src', '/assets/icons/flags/gb.svg');
    await expect(page.getByText('◫ Hybrid')).toBeVisible();
    await expect(page.getByText('Location · London')).toBeVisible();
    const application = page.getByRole('link', { name: 'Apply at original listing' });
    await expect(application).toHaveAttribute('href', 'https://apply.example.test/ROLE-TEST');
    await expect(application).toHaveAttribute('rel', 'noopener noreferrer');
    const filters = page.locator('#op-filters');
    await filters.getByLabel('Role family').selectOption('BANKING_PAYMENTS');
    await filters.getByLabel('Work arrangement').selectOption('HYBRID');
    await filters.getByLabel('Region').selectOption('EUROPE');
    await filters.getByLabel('Country').selectOption('GB');
    await expect(page.locator('#op-total')).toHaveText('1');
    await filters.getByLabel('Keyword').fill('not a match');
    await expect(page.locator('#op-total')).toHaveText('0');
    await expect(page.getByText('No verified active opportunities match these filters.')).toBeVisible();
    if (test.info().project.name === 'mobile') {
        const dimensions = await page.evaluate(() => ({
            document: document.documentElement.scrollWidth,
            viewport: document.documentElement.clientWidth
        }));
        expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport + 1);
    }
});

test('Career Atlas removes an expired card and its counts without a relay refresh', async ({ page }) => {
    const now = new Date('2026-12-23T12:00:00Z');
    await page.clock.install({ time: now });
    const fixture = publishedFixture();
    Object.assign(fixture.records[0], {
        firstPublishedAt: now.toISOString(),
        lastVerifiedAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + 30000).toISOString()
    });
    let reads = 0;
    await page.route('**/functions/v1/gpir-source-directory?catalog=open-positions', route => {
        reads++;
        return route.fulfill({ json: fixture, headers: { 'access-control-allow-origin': '*' } });
    });
    await page.goto('/pages/repository/open-positions.html');
    await expect(page.locator('#op-total')).toHaveText('1');
    await expect(page.getByRole('heading', { name: 'Synthetic QA role', includeHidden: true })).toHaveCount(1);
    await page.clock.fastForward(30000);
    await expect(page.locator('#op-total')).toHaveText('0');
    await expect(page.locator('#op-employers')).toHaveText('0');
    await expect(page.getByRole('heading', { name: 'Synthetic QA role', includeHidden: true })).toHaveCount(0);
    expect(reads).toBe(1);
});
