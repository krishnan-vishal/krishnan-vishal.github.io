import {test,expect} from '@playwright/test';
const cases=[
 ['swift','Payment Infra Library','/pages/intelligence/swift-messaging.html'],
 ['correspondent','Global Flow','/global-payment-infrastructure-networks-interoperability-gpir-research-fintechoisis/'],
 ['infrastructure','Payment Infra Library','/global-payment-infrastructure-networks-interoperability-gpir-research-fintechoisis/'],
 ['rtp','Payment Intelligence','/global-rtp-directory-instant-payments-factbook-gpir-research-fintechoisis/'],
 ['cards','Cards','/cards-intelligence-gpir-domain-fintechoisis/'],
 ['wallets','Payment Infra Library','/global-wallets-mobile-money-super-apps-financial-inclusion-gpir-research-fintechoisis/'],
 ['digital-finance','Money Movement','/stablecoins-cbdcs-tokenized-money-digital-asset-payments-gpir-research-fintechoisis/'],
 ['treasury','Global Flow','/pages/fx/treasury.html'],
 ['fx-trading','Global Flow','/pages/intelligence/fx-trading-settlement.html']
];
for(const [id,header,destination] of cases){
 test('Architecture discovery lands directly at '+header+' / '+id,async({page})=>{
  await page.goto('/',{waitUntil:'domcontentloaded'});
  const card=page.locator('#architecture-library a[data-menu-target="gpir-menu-'+id+'"]');
  const target=page.locator('#gpir-menu-'+id);
  const trigger=target.locator('xpath=ancestor::li[contains(concat(" ",normalize-space(@class)," ")," nav-item-mega ")][1]/a[contains(@class,"nav-mega-trigger")]');
  await expect(card).toHaveCount(1);
  await expect(trigger).toContainText(header);
  await expect(card).toHaveAttribute('href',destination);
  const menu=target.locator('xpath=ancestor::*[contains(concat(" ",normalize-space(@class)," ")," mega-menu ")][1]');
  expect(await menu.locator('a[href="'+destination+'"]').count()).toBeGreaterThan(0);
  const response=await page.request.get(destination);
  expect(response.ok()).toBe(true);
  expect(response.headers()['content-type']).toContain('text/html');
  await Promise.all([page.waitForURL(url=>url.pathname===destination),card.click()]);
  expect(new URL(page.url()).pathname).toBe(destination);
  if(id==='swift'||id==='fx-trading'){
   await expect(page.locator('main h2')).toHaveText('Coming Soon');
   await expect(page.locator('main .topic-art')).toBeVisible();
   await expect(page.locator('main h1')).toHaveText(id==='swift'?'SWIFT Messaging Network':'FX Trading & Settlement');
  }
 });
}
