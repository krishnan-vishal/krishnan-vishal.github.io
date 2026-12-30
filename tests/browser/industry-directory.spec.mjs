import { test, expect } from '@playwright/test';

// Synthetic candidate verification only; production acceptance uses actual
// entitled readback after deployment, never fixtures or mocked credentials.
const id = 'gpir-expert:'+'a'.repeat(32);
const source = {url:'https://example.org/bio',publisher:'Fixture',checkedAt:'2026-12-28'};
const profile = {id,name:'Alpha Example',title:'Director',employer:'Fixture firm',jurisdiction:'Fixture country',
  sortKey:'alpha example',regions:['APAC'],topics:['Cards'],verifiedYears:16,checkedAt:'2026-12-28',officialBio:source,
  summary:{text:'Fixture summary',source},contribution:{text:'Fixture contribution',source},career:[],qualifications:[],recognition:[],corrections:[]};
const row={id:'FIX-A',name:'Alpha Fixture Bank',category:'Central Bank',country:'Fixture country',regions:['APAC'],officialUrl:'https://example.org',initial:'A'};
const route='/pages/intelligence/trusted-source-network.html?view=industry';

async function fixture(page, authorized) {
  await page.route('**/assets/js/gpir-supabase-public-config.js',r=>r.fulfill({
    contentType:'application/javascript',
    body:"window.GPIR_SUPABASE_PUBLIC_CONFIG={url:location.origin,publishableKey:'fixture'};"
  }));
  await page.route('**/assets/js/gpir-reader-auth.js',r=>r.fulfill({
    contentType:'application/javascript',
    body:'window.GPIRReaderAuth={sessionReady:Promise.resolve('+(authorized?"{access_token:'fixture'}":"null")+')};'
  }));
  await page.route('**/scripts/m34/supabase-browser-client.js',r=>r.fulfill({contentType:'application/javascript',body:''}));
  await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',body:''}));
  await page.route('**/functions/v1/gpir-source-directory?*',r=>{
    const q=new URL(r.request().url()).searchParams;
    let data;
    if (!authorized) data={access:'UNAUTHENTICATED'};
    else if(q.get('catalog')==='industry'){
      const cards=q.get('letter')==='Z'?[]:[row];
      data={access:'ALLOW',total:cards.length,page:1,pageSize:20,regions:['APAC'],countries:['Fixture country'],categories:['Central Bank'],cards};
    }else data={access:'ALLOW',total:1,regions:['APAC'],jurisdictions:['Fixture country'],topics:['Cards'],cards:[profile]};
    return r.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
  });
}

test.describe('GPIR #1127 candidate directory',()=>{
  test.beforeEach(async({baseURL})=>{
    test.skip(!/^http:\/\/(?:127\.0\.0\.1|localhost):/.test(baseURL || ''),'Synthetic candidate only; not a production acceptance claim');
  });
  test('guest sees no institutional or expert records',async({page})=>{
    await fixture(page,false);
    await page.goto(route);
    await expect(page.locator('#industry-access')).toBeVisible();
    await expect(page.locator('#industry-browser')).toBeHidden();
    await expect(page.locator('#industry-cards')).toBeEmpty();
    await page.goto('/pages/intelligence/domain-experts.html?profile='+encodeURIComponent(id));
    await expect(page.locator('#expert-access')).toBeVisible();
    await expect(page.getByText('Alpha Example')).toHaveCount(0);
  });
  test('entitled fixture filters institutions alphabetically and opens an exact expert permalink',async({page})=>{
    await fixture(page,true);
    await page.goto(route);
    await expect(page.getByRole('heading',{name:'Alpha Fixture Bank'})).toBeVisible();
    await expect(page.getByRole('link',{name:'Official source'})).toHaveAttribute('href','https://example.org/');
    await page.locator('#industry-letters').getByRole('button',{name:'Z',exact:true}).click();
    await expect(page.getByText('No registry-qualified institutions match these selections.')).toBeVisible();
    await page.locator('#industry-letters').getByRole('button',{name:'All',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Alpha Fixture Bank'})).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    await page.goto('/pages/intelligence/domain-experts.html?profile='+encodeURIComponent(id));
    await expect(page.getByRole('heading',{name:'Alpha Example'})).toBeVisible();
    await expect(page.getByRole('link',{name:'Permanent profile link'})).toHaveAttribute('href','/pages/intelligence/domain-experts.html?profile='+encodeURIComponent(id));
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  });
});
