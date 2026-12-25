import { expect, test } from '@playwright/test';

const publishedFixture = (now = new Date()) => ({
    schemaVersion: '1.0',
    access: 'ALLOW',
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
            validatedAt: now.toISOString().slice(0, 10),
            postedAt: now.toISOString().slice(0, 10)
        },
        firmCountryEvidence: {
            url: 'https://jobs.example.test/employer',
            checkedAt: now.toISOString().slice(0, 10)
        },
        applicationUrl: 'https://apply.example.test/ROLE-TEST',
        status: 'ACTIVE',
        accessClass: 'ENTITLED',
        firstPublishedAt: now.toISOString(),
        lastVerifiedAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + 10 * 86400000).toISOString()
    }]
});

async function fixtureSession(page, readerId = null) {
    await page.route('**/supabase-js@2.117.1/dist/umd/supabase.min.js', route => route.fulfill({contentType:'application/javascript',body:''}));
    await page.route('**/assets/js/gpir-reader-auth.js',route=>route.fulfill({
        contentType:'application/javascript',
        body:'window.GPIRReaderAuth={getSession:async()=>('+JSON.stringify({access_token:'synthetic-browser-fixture',user:readerId?{id:readerId}:undefined})+')};'
    }));
}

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
    await fixtureSession(page);
    await page.route('**/functions/v1/gpir-source-directory?catalog=open-positions', route =>
        route.fulfill({ contentType: 'application/json', headers: {'access-control-allow-origin':'*','access-control-allow-headers':'apikey, authorization','access-control-allow-methods':'GET, OPTIONS'}, body: JSON.stringify(publishedFixture()) }));
    await page.route('**/assets/data/fx/country-currency-registry.json', route =>
        route.fulfill({ contentType: 'application/json', body: JSON.stringify({
            countries: [{ country: 'United Kingdom', countryCode: 'GB', region: 'EUROPE', currencyCode:'GBP' }]
        }) }));
    await page.goto('/pages/repository/open-positions.html');
    await expect(page.locator('#op-total')).toHaveText('1');
    await expect(page.locator('#op-master-seal .op-ask-seal')).toBeVisible();
    await expect(page.locator('#op-filters').getByLabel('Country')).toBeDisabled();
    await expect(page.locator('.op-signature-job')).toHaveCount(0);
    const panelOrder=await page.evaluate(()=>{const form=document.querySelector('#op-filters'),world=document.querySelector('#op-world'),master=document.querySelector('#op-master');const f=form.getBoundingClientRect(),w=world.getBoundingClientRect();return {first:f.bottom<=w.top,aligned:Math.abs(f.left-w.left)<2,integrated:world.contains(master)&&form.closest('.op-workspace')===world.closest('.op-workspace')&&!!form.closest('header'),colors:new Set([...master.children].map(c=>getComputedStyle(c).backgroundImage)).size};});
    expect(panelOrder).toEqual({first:true,aligned:true,integrated:true,colors:8});
    await page.locator('#op-filters').getByLabel('Role family').selectOption('BANKING_PAYMENTS');
    await expect(page.locator('#op-jobs-function .op-signature-job')).toHaveCount(1);
    await expect(page.locator('#op-master')).toBeHidden();
    await page.locator('#op-scope-nav').getByRole('link',{name:'World',exact:true}).click();
    await expect(page.locator('.op-signature-job')).toHaveCount(0);
    await page.locator('#op-master').getByRole('link', { name: 'United Kingdom', exact: true }).click();
    await expect(page).toHaveURL(/atlasRegion=UK/);
    await expect(page.locator('#op-world')).toBeHidden();
    await expect(page.locator('#op-master')).toBeHidden();
    await expect(page.locator('.op-signature-job')).toHaveCount(0);
    await expect(page.locator('.op-signature-region')).toHaveCount(1);
    await expect(page.locator('.op-signature-country').filter({hasText:'United Kingdom'}).locator('.op-ask-seal')).toHaveCount(1);
    await page.locator('.op-signature-country').filter({hasText:'United Kingdom'}).click();
    await expect(page).toHaveURL(/countryCode=GB/);
    await expect(page.locator('.op-country[open]')).toHaveCount(0);
    await expect(page.locator('.op-signature-region')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Synthetic QA role' })).toBeVisible();
    await page.locator('.op-country>summary').click();
    await expect(page.locator('.op-country[open]')).toHaveCount(1);
    const countryCTA = page.getByRole('link', { name: 'Explore United Kingdom opportunities →', exact: true });
    await expect(countryCTA).toHaveAttribute('href', '#op-jobs-gb');
    await countryCTA.click();
    await expect(page.locator('#op-jobs-gb')).toBeFocused();
    await expect(page.getByRole('heading', { name: 'Synthetic QA role' })).toBeVisible();
    await expect(page.getByText('ENTITLED', {exact:true})).toBeVisible();
    await expect(page.getByText('Hiring organization · United Kingdom')).toBeVisible();
    await expect(page.locator('.op-firm-country img')).toHaveAttribute('src', '/assets/icons/flags/gb.svg');
    await expect(page.getByText('◫ Hybrid', {exact:true})).toBeVisible();
    await expect(page.locator('#op-master .op-master-region')).toHaveCount(8);
    await expect(page.locator('#op-master [data-atlas-region="UK"] .op-ask-seal')).toHaveCount(1);
    await expect(page.locator('#op-master .op-ask-seal')).toHaveCount(1);
    await expect(page.locator('.op-country[open] .op-ask-seal')).toBeVisible();
    await expect(page.locator('.op-passport .op-ask-seal')).toBeVisible();
    await expect(page.locator('.op-passport .op-ask-seal')).toContainText('ENDORSED');
    await expect(page.locator('.op-passport .op-job-employer')).toHaveText('Fixture Bank · London');
    const application = page.getByRole('link', { name: 'Apply at original listing' });
    await expect(application).toHaveAttribute('href', 'https://apply.example.test/ROLE-TEST');
    await expect(page.getByRole('button', { name: 'Synthetic QA role', exact: true })).toHaveAttribute('aria-haspopup', 'dialog');
    await expect(application).toHaveAttribute('rel', 'noopener noreferrer');
    const filters = page.locator('#op-filters');
    await filters.getByLabel('Role family').selectOption('BANKING_PAYMENTS');
    await expect(page.locator('.op-country[open]')).toHaveCount(0);
    await filters.getByLabel('Work arrangement').selectOption('HYBRID');
    await filters.getByLabel('Region').selectOption('UK');
    await filters.getByLabel('Country').selectOption('GB');
    await expect(page.locator('#op-total')).toHaveText('1');
    await filters.getByLabel('Keyword').fill('not a match');
    // The approved Master World card remains a global intelligence summary;
    // filtering the stream does not change the actual worldwide total.
    await expect(page.locator('#op-total')).toHaveText('1');
    await expect(page.locator('.op-passport')).toHaveCount(0);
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
    // The Node-side fixture and browser-side clock must share the same date.
    const fixture = publishedFixture(now);
    Object.assign(fixture.records[0], {
        firstPublishedAt: now.toISOString(),
        lastVerifiedAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + 30000).toISOString()
    });
    await fixtureSession(page);
    let reads = 0;
    await page.route('**/functions/v1/gpir-source-directory?catalog=open-positions', route => {
        if(route.request().method() === 'GET') reads++;
        return route.fulfill({ json: fixture, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers':'apikey, authorization','access-control-allow-methods':'GET, OPTIONS' } });
    });
    await page.goto('/pages/repository/open-positions.html');
    await expect(page.locator('#op-total')).toHaveText('1');
    await page.locator('#op-master').getByRole('link',{name:'United Kingdom',exact:true}).click();
    await page.locator('.op-signature-country').filter({hasText:'United Kingdom'}).click();
    await expect(page.getByRole('heading', { name: 'Synthetic QA role', includeHidden: true })).toHaveCount(1);
    await page.clock.fastForward(30000);
    await expect(page.locator('#op-total')).toHaveText('0');
    await expect(page.locator('#op-employers')).toHaveText('0');
    await expect(page.getByRole('heading', { name: 'Synthetic QA role', includeHidden: true })).toHaveCount(0);
    await expect(page.locator('.op-ask-seal')).toHaveCount(0);
    expect(reads).toBe(1);
});

test('Career Atlas does not render a non-entitled record', async ({ page }) => {
    await fixtureSession(page);
    const fixture=publishedFixture();
    fixture.records[0].accessClass='PUBLIC';
    await page.route('**/functions/v1/gpir-source-directory?catalog=open-positions', route=>
        route.fulfill({json:fixture,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'apikey, authorization','access-control-allow-methods':'GET, OPTIONS'}}));
    await page.goto('/pages/repository/open-positions.html');
    await expect(page.locator('#op-total')).toHaveText('0');
    await expect(page.getByRole('heading',{name:'Synthetic QA role',includeHidden:true})).toHaveCount(0);
});


test('Career Atlas preserves the country shell and withholds vacancy data on denied subscriber access', async ({ page }) => {
    await fixtureSession(page);
    await page.route('**/functions/v1/gpir-source-directory?catalog=open-positions', route =>
        route.fulfill({status:403,json:{error:'ENTITLEMENT_REQUIRED'},headers:{
            'access-control-allow-origin':'*','access-control-allow-headers':'apikey, authorization','access-control-allow-methods':'GET, OPTIONS'}}));
    await page.goto('/pages/repository/open-positions.html');
    await expect(page.getByText('ENTITLED · A GPIR subscription is required to view opportunities.')).toBeVisible();
    await expect(page.getByRole('link',{name:'Manage subscription in My GPIR'})).toBeVisible();
    await expect(page.locator('#op-total')).toHaveText('—');
    await expect(page.locator('#op-master .op-region-title')).toHaveCount(8);
    await expect(page.locator('.op-passport')).toHaveCount(0);
    await expect(page.locator('.op-ask-seal')).toHaveCount(0);
    await page.locator('#op-master').getByRole('link',{name:'APAC',exact:true}).click();
    await page.locator('#op-filters').getByLabel('Country').selectOption('IN');
    await expect(page.locator('.op-country[data-country="IN"][open]')).toHaveCount(0);
    await page.locator('.op-country[data-country="IN"]>summary').click();
    await expect(page.locator('.op-country[data-country="IN"]')).toHaveAttribute('open','');
    await page.locator('.op-country[data-country="IN"] .op-signature-distribution>summary').click();
    await expect(page.locator('.op-country[data-country="IN"] .op-role-label strong').first()).toHaveText('—');
    await page.getByRole('link',{name:'Explore India opportunities →'}).click();
    await expect(page.locator('#op-jobs-in')).toBeFocused();
    await expect(page.locator('.op-passport')).toHaveCount(0);
});


test('authenticated reader restores and explicitly saves or clears scoped requirements', async ({page})=>{
    await fixtureSession(page,'11111111-1111-4111-8111-111111111111');
    let prefs={q:'Synthetic',workMode:'HYBRID'},writes=0;
    const headers={'access-control-allow-origin':'*','access-control-allow-headers':'apikey, authorization, content-type','access-control-allow-methods':'GET, POST, OPTIONS'};
    await page.route('**/functions/v1/gpir-source-directory?catalog=open-positions*',route=>{
        if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
        if(route.request().method()==='POST'){
            const body=route.request().postDataJSON();
            expect(Object.keys(body).every(k=>['action','filters'].includes(k))).toBeTruthy();
            prefs=body.action==='reset'?{}:body.filters;writes++;
            return route.fulfill({json:{preferences:prefs},headers});
        }
        return route.fulfill({json:{...publishedFixture(),preferences:prefs},headers});
    });
    await page.goto('/pages/repository/open-positions.html');
    await expect(page.locator('#op-filters input[name=q]')).toHaveValue('Synthetic');
    await expect(page.locator('#op-save-preferences')).toBeEnabled();
    await page.locator('#op-filters input[name=q]').fill('different');
    expect(writes).toBe(0);
    await page.locator('#op-save-preferences').click();
    await expect(page.locator('#op-preference-status')).toHaveText('Your requirements are saved to your GPIR account.');
    await page.reload();
    await expect(page.locator('#op-filters input[name=q]')).toHaveValue('different');
    await page.locator('#op-reset-preferences').click();
    await expect(page.locator('#op-preference-status')).toHaveText('Saved requirements cleared.');
    await expect(page.locator('#op-filters input[name=q]')).toHaveValue('');
    expect(writes).toBe(2);
});

test('Career Atlas renders neighboring compact passports with accessible role details and direct links', async ({page})=>{
    await fixtureSession(page);
    const fixture=publishedFixture();
    fixture.records.push({...fixture.records[0],id:'fixture-employer:ROLE-SECOND',dedupeKey:'fixture-employer:ROLE-SECOND',title:'Second synthetic QA role',applicationUrl:'https://apply.example.test/ROLE-SECOND'});
    await page.route('**/functions/v1/gpir-source-directory?catalog=open-positions',route=>route.fulfill({json:fixture,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'apikey, authorization','access-control-allow-methods':'GET, OPTIONS'}}));
    await page.goto('/pages/repository/open-positions.html?region=EUROPE&countryCode=GB');
    const cards=page.locator('.op-passport');
    await expect(cards).toHaveCount(2);
    await expect(cards.first()).toBeVisible();
    const first=await cards.first().boundingBox(),second=await cards.nth(1).boundingBox();
    expect(second.y).toBeGreaterThan(first.y);
    expect(Math.abs(second.x-first.x)).toBeLessThan(2);
    if(page.viewportSize().width>680){const identity=await cards.first().locator('.op-compact-identity').boundingBox();const actions=await cards.first().locator('.op-signature-actions').boundingBox();expect(actions.x).toBeGreaterThan(identity.x);expect(first.height).toBeLessThan(220);}
    await expect(cards.getByRole('button',{name:'Second synthetic QA role',exact:true})).toHaveAttribute('aria-haspopup','dialog');
    await expect(cards.getByRole('button',{name:'Synthetic QA role',exact:true})).toHaveAttribute('aria-haspopup','dialog');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await cards.getByRole('button',{name:'Synthetic QA role',exact:true}).click();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await expect(page.getByRole('dialog',{name:'Synthetic QA role'}).getByText('Professional mandate')).toBeVisible();
    await expect(page.getByRole('dialog',{name:'Synthetic QA role'}).getByText('Original published date')).toBeVisible();
    await expect(page.getByRole('dialog',{name:'Synthetic QA role'}).getByText('Requirements / core expertise')).toBeVisible();
    await expect(page.getByRole('dialog',{name:'Synthetic QA role'}).getByRole('link',{name:'Apply at original listing: Synthetic QA role',exact:true})).toHaveAttribute('href','https://apply.example.test/ROLE-TEST');
    await page.getByRole('button',{name:'Close role'}).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(cards).toHaveCount(2);
});

test('Signature outline wraps the entire card and selected scope navigates without stale cards', async ({page})=>{
    await fixtureSession(page);
    await page.route('**/functions/v1/gpir-source-directory?catalog=open-positions',route=>route.fulfill({json:publishedFixture(),headers:{'access-control-allow-origin':'*','access-control-allow-headers':'apikey, authorization','access-control-allow-methods':'GET, OPTIONS'}}));
    await page.goto('/pages/repository/open-positions.html');
    await expect(page.locator('#op-total')).toHaveText('1');
    const frame=await page.locator('.op-workspace').evaluate(el=>({before:getComputedStyle(el,'::before').content,after:getComputedStyle(el,'::after').content,background:getComputedStyle(el).backgroundImage}));
    expect(frame.before).toBe('none');expect(frame.after).toBe('none');expect(frame.background).toContain('linear-gradient');
    await page.locator('#op-master').getByRole('link',{name:'United Kingdom',exact:true}).click();
    await page.locator('.op-signature-country').filter({hasText:'United Kingdom'}).click();
    await expect(page.locator('.op-country[open]')).toHaveCount(0);
    await expect(page.locator('.op-signature-job')).toBeVisible();
    await expect(page.locator('.op-country-workspace .op-passport-stream')).toBeVisible();
    await expect(page.locator('.op-job-facts')).toContainText('Published');
    await expect(page.locator('.op-job-compact-skills')).toContainText('SQL');
    expect(await page.locator('.op-signature-job .op-ask-seal').evaluate(el=>getComputedStyle(el).backgroundImage)).toContain('ask-endorsed-approved.webp');
    await page.goBack();
    await expect(page.locator('.op-signature-region')).toBeVisible();
    await expect(page.locator('.op-signature-job')).toHaveCount(0);
    await page.goForward();
    await expect(page.locator('.op-signature-job')).toBeVisible();
    await page.getByRole('button',{name:'Synthetic QA role',exact:true}).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.locator('#op-scope-nav').getByRole('link',{name:'United Kingdom',exact:true}).click();
    await expect(page.locator('.op-country')).toHaveCount(0);
    await expect(page.locator('.op-signature-job')).toHaveCount(0);
    await page.locator('#op-home-link').click();
    await expect(page.locator('#op-world')).toBeVisible();
    await expect(page.locator('.op-signature-region,.op-country,.op-signature-job')).toHaveCount(0);
});
