const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

const labels = ['GPIR','Money Movement','Payment Infra Library','Global Flow','Cards','Regulation and AML','Payment Intelligence','Repository'];
const base = process.env.GPIR_BASE_URL || 'http://127.0.0.1:8765';
test('PR935 expanded desktop menu visual evidence', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Desktop expanded-menu evidence');
  test.setTimeout(120000);
  await page.setViewportSize({width:1440,height:900});
  await page.goto(base, {waitUntil:'domcontentloaded'});
  const triggers = page.locator('#main-nav > ul > li > .nav-mega-trigger');
  await expect(triggers).toHaveCount(8);
  const names = await triggers.locator(':scope > span').allTextContents();
  expect(names.map(s=>s.trim())).toEqual(labels);
  const out = process.env.GPIR_EXPANDED_SCREENSHOT_DIR || testInfo.outputPath('expanded');
  fs.mkdirSync(out,{recursive:true});
  const report=[];
  for(let i=0;i<labels.length;i++){
    const trigger=triggers.nth(i);
    const panel=trigger.locator('..').locator(':scope > .mega-menu');
    await trigger.hover();
    await expect(trigger).toHaveAttribute('aria-expanded','true',{timeout:5000});
    await expect(panel).toBeVisible();
    await page.waitForTimeout(300);
    const bounds=await panel.boundingBox();
    const triggerBounds=await trigger.boundingBox();
    await page.screenshot({path:path.join(out,String(i+1).padStart(2,'0')+'-'+labels[i].toLowerCase().replace(/[^a-z0-9]+/g,'-')+'.png'),animations:'disabled'});
    report.push({name:labels[i],bounds,triggerBounds,links:await panel.locator('a[href]').count(),intro:await panel.locator('.gpir-menu-intro').count()});
    await page.mouse.move(2,2);
    await page.waitForTimeout(350);
  }
  fs.writeFileSync(path.join(out,'expanded-menu-measurements.json'),JSON.stringify(report,null,2));
  for(const r of report){
    expect(r.bounds,r.name).not.toBeNull();
    expect(r.bounds.x,r.name+' left edge').toBeGreaterThanOrEqual(-1);
    expect(r.bounds.x+r.bounds.width,r.name+' right edge').toBeLessThanOrEqual(1441);
    expect(r.bounds.y+r.bounds.height,r.name+' bottom edge').toBeLessThanOrEqual(901);
    expect(r.intro,r.name+' introduction').toBe(1);
  }
});
