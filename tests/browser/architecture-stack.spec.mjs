import {test,expect} from '@playwright/test';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
test('Architecture Stack: nine mapped cards and contained horizontal layers',async({page},info)=>{
 await page.goto('/',{waitUntil:'domcontentloaded'});
 const section=page.locator('#architecture-library.gpir-architecture-stack');
 test.skip(await section.count()===0,'Architecture Stack candidate only');
 await expect(section.locator('.ast-layer')).toHaveCount(3);
 await expect(section.locator('.ast-card')).toHaveCount(9);
 await expect(section.locator('.ast-art svg')).toHaveCount(9);
 await expect(section.locator('.ast-cta')).toHaveCount(9);
 await expect(section.locator('.ast-description')).toHaveCount(9);
 await expect(section.locator('.ast-cta[data-menu-mapping]')).toHaveCount(9);
 await expect(section.locator('.ast-insight,.ast-mapping')).toHaveCount(0);
 const descriptions=await section.locator('.ast-description').allTextContents();
 expect(new Set(descriptions).size).toBe(9);
 expect(descriptions.every(s=>s.length>50&&s.split(/\s+/).length<=30)).toBe(true);
 const rail=section.locator('.ast-rail');
 const dir=process.env.GPIR_EXPANDED_SCREENSHOT_DIR||info.outputPath('architecture-stack');mkdirSync(dir,{recursive:true});
 const report=[];
 for(const width of info.project.name==='desktop'?[1700,1200,700]:[390]){
  await page.setViewportSize({width,height:1000});
  await page.evaluate(()=>document.fonts.ready);
  const m=await section.evaluate(el=>({width:innerWidth,documentWidth:document.documentElement.scrollWidth,sectionHeight:el.getBoundingClientRect().height,railWidth:el.querySelector('.ast-rail').clientWidth,railScrollWidth:el.querySelector('.ast-rail').scrollWidth,cardRows:new Set([...el.querySelectorAll('.ast-layer')].map(c=>Math.round(c.getBoundingClientRect().top))).size,targets:[...el.querySelectorAll('.ast-cta,.ast-selector a')].map(a=>a.getBoundingClientRect().height),galleryWidth:document.querySelector('.ledger-stack').getBoundingClientRect().width,gallerySectionWidth:document.querySelector('#dashboard-gallery').getBoundingClientRect().width}));
  expect(m.documentWidth).toBeLessThanOrEqual(width+1);
  expect(m.galleryWidth).toBeLessThanOrEqual(m.gallerySectionWidth);
  expect(m.cardRows).toBe(1);expect(m.railScrollWidth).toBeGreaterThan(m.railWidth*2);
  expect(m.targets.every(n=>n>=44)).toBe(true);
  for(let i=0;i<3;i++){
   await rail.evaluate((el,i)=>{el.scrollLeft=el.children[i].offsetLeft-el.children[0].offsetLeft;},i);
   await expect.poll(()=>rail.evaluate((el,i)=>Math.abs(el.children[i].getBoundingClientRect().left-el.getBoundingClientRect().left),i)).toBeLessThan(4);
   await section.screenshot({path:join(dir,'architecture-stack-'+width+'-layer-'+(i+1)+'.png'),animations:'disabled'});
  }report.push(m);
 }writeFileSync(join(dir,'architecture-stack-'+info.project.name+'.json'),JSON.stringify(report,null,2));
});
