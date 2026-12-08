import {test,expect} from '@playwright/test';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
test('Premium Midnight section: approved hierarchy, accessibility and archive binding',async({page},testInfo)=>{
 await page.goto('/',{waitUntil:'domcontentloaded'});
 const section=page.locator('#command-centre.gpir-midnight');
 test.skip(await section.count()===0,'Premium Midnight candidate only');
 const dir=process.env.GPIR_EXPANDED_SCREENSHOT_DIR||testInfo.outputPath('payment-news');
 mkdirSync(dir,{recursive:true});
 await expect(section.locator('h2')).toHaveCount(1);
 await expect(section.locator('h2')).toHaveText(/Executive\s*Intelligence\s*Centre/);
 const cards=section.locator('.midnight-row');
 await expect(cards).toHaveCount(6);
 await expect(cards.locator('h3')).toHaveText(['Payments','Regulations','Mergers & Acquisitions','Research','Innovation','Markets']);
 await expect(section.locator('.midnight-icon svg[aria-hidden="true"]')).toHaveCount(6);
 await expect(section.locator('.midnight-content li')).toHaveCount(12);
 await expect(section.locator('.midnight-action a')).toHaveCount(6);
 await expect(section.locator('.gpir-news-state')).toHaveCount(1,{timeout:30000});
 await expect(section.locator('.midnight-feature')).toBeVisible();
 await expect(section.getByRole('link',{name:'ASK GPIR',exact:true})).toHaveCount(1);
 await expect(section.locator('[data-news-stream="deals"] a')).toHaveAttribute('href','/pages/intelligence/smart.html?period=YTD&topics=deals');
 const report=[];
 const widths=testInfo.project.name==='desktop'?[1700,1100,700]:[390];
 for(const width of widths){
   await page.setViewportSize({width,height:1000});
   await page.evaluate(()=>document.fonts.ready);
   const metrics=await section.evaluate(el=>{const shell=el.querySelector('.midnight-shell'),left=el.querySelector('.midnight-left').getBoundingClientRect(),right=el.querySelector('.midnight-rows').getBoundingClientRect();return {viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,columns:getComputedStyle(shell).gridTemplateColumns,stacked:right.top>=left.bottom-1,railWidth:el.querySelector(".midnight-rows").clientWidth,railScrollWidth:el.querySelector(".midnight-rows").scrollWidth,sectionHeight:el.getBoundingClientRect().height,rows:new Set([...el.querySelectorAll('.midnight-row')].map(c=>Math.round(c.getBoundingClientRect().top))).size,targets:[...el.querySelectorAll('.midnight-action a,.midnight-buttons a')].map(a=>a.getBoundingClientRect().height)}});
   expect(metrics.documentWidth).toBeLessThanOrEqual(metrics.viewport+1);
   expect(metrics.rows).toBe(width<=1100?1:2);
   if(width<=1100)expect(metrics.railScrollWidth).toBeGreaterThan(metrics.railWidth);
   expect(metrics.stacked).toBe(width<=1100);
   expect(metrics.targets.every(n=>n>=44)).toBe(true);
   await section.screenshot({path:join(dir,'payment-news-midnight-'+width+'.png'),animations:'disabled'});
   report.push(metrics);
 }
 writeFileSync(join(dir,'payment-news-midnight-'+testInfo.project.name+'.json'),JSON.stringify(report,null,2));
});
