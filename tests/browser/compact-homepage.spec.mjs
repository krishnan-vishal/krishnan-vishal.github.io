import {test,expect} from '@playwright/test';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

test('compact homepage runtime map and resource accessibility',async({page},testInfo)=>{
  await page.goto('/',{waitUntil:'domcontentloaded'});
  const hero=page.locator('.gpir-compact-hero');
  test.skip(await hero.count()===0,'Only applies to approved compact homepage');
  await expect(hero).toBeVisible();
  const map=page.locator('#world-map-canvas');
  await expect(map.locator('.wm-marker--active').first()).toBeVisible({timeout:30000});
  await expect(map.locator('.wm-marker--active')).toHaveCount(21);
  await expect(page.locator('#gpir-capabilities .gpir-capability')).toHaveCount(6);
  await expect(page.locator('#fxTicker')).toBeAttached();
  await expect(page.locator('#announcementTicker')).toBeAttached();
  await expect(page.locator('#gpir-existing-content')).not.toHaveAttribute('open','');
  const directory=process.env.GPIR_EXPANDED_SCREENSHOT_DIR||testInfo.outputPath('homepage');
  mkdirSync(directory,{recursive:true});
  await page.screenshot({path:join(directory,'homepage-runtime-'+testInfo.project.name+'.png'),fullPage:true,animations:'disabled'});
  const uae=map.getByRole('link',{name:'UAE — Active',exact:true});
  // Dispatch a native click to exercise the existing marker handler even in dense map clusters.
  await uae.evaluate(el=>el.click());
  const selection=page.locator('#gpir-country-selection');
  await expect(selection).toContainText('United Arab Emirates');
  await expect(selection.locator('a[href="/vk-gpi-mea-uae-2026-002/"]')).toBeVisible();
  await page.screenshot({path:join(directory,'homepage-country-'+testInfo.project.name+'.png'),fullPage:true,animations:'disabled'});
  await page.locator('#gpir-capabilities').getByRole('link',{name:/Trusted Research/}).click();
  await expect(page.locator('#gpir-existing-content')).toHaveAttribute('open','');
  await expect(page.locator('#research')).toBeVisible();
  const report=await page.evaluate(()=>({markers:document.querySelectorAll('#world-map-markers .wm-marker').length,active:document.querySelectorAll('#world-map-markers .wm-marker--active').length,viewport:innerWidth,documentWidth:document.documentElement.scrollWidth}));
  expect(report.documentWidth).toBeLessThanOrEqual(report.viewport+1);
  writeFileSync(join(directory,'homepage-runtime-'+testInfo.project.name+'.json'),JSON.stringify(report,null,2));
});
