import {test,expect} from '@playwright/test';
const cases=[
 ['swift','Payment Infra Library'],['correspondent','Global Flow'],['infrastructure','Payment Infra Library'],['rtp','Payment Intelligence'],['cards','Cards'],['wallets','Payment Infra Library'],['digital-finance','Money Movement'],['treasury','Global Flow'],['fx-trading','Global Flow']
];
for(const [id,header] of cases){
 test('Architecture discovery opens '+header+' / '+id,async({page})=>{
  await page.goto('/',{waitUntil:'domcontentloaded'});
  const card=page.locator('#architecture-library a[data-menu-target="gpir-menu-'+id+'"]');
  await expect(card).toHaveCount(1);
  await card.click();
  const target=page.locator('#gpir-menu-'+id);
  const trigger=target.locator('xpath=ancestor::li[contains(concat(" ",normalize-space(@class)," ")," nav-item-mega ")][1]/a[contains(@class,"nav-mega-trigger")]');
  await expect(trigger).toContainText(header);
  await expect(trigger).toHaveAttribute('aria-expanded','true');
  await expect(target).toHaveClass(/gpir-menu-discovery-target/);
  await expect(target).toBeFocused();
  await expect(target).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/');
  if(id==='swift'||id==='fx-trading'){
   await target.click();
   await expect(page.locator('main h2')).toHaveText('Coming Soon');
   await expect(page.locator('main .topic-art')).toBeVisible();
   await expect(page.locator('main h1')).toHaveText(id==='swift'?'SWIFT Messaging Network':'FX Trading & Settlement');
  }
 });
}
