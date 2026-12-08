import {test,expect} from '@playwright/test';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
test('Country Stack Midnight Gold: canonical destinations and responsive layout',async({page},info)=>{
 await page.goto('/',{waitUntil:'domcontentloaded'});
 const section=page.locator('#dashboard-gallery.gpir-country-ledgers');
 test.skip(await section.count()===0,'Country Stack candidate only');
 await expect(section.locator('h2')).toHaveText('Dashboard Gallery');
 await expect(section.locator('.ledger-country')).toHaveCount(5);
 await expect(section.locator('.ledger-node')).toHaveCount(25);
 await expect(section.locator('.ledger-significance')).toHaveCount(0);
 await expect(section.locator('.ledger-node p')).toHaveCount(25);
 expect((await section.locator('.ledger-node p').allTextContents()).every(s=>s.length>15)).toBe(true);
 await expect(section.locator('.ledger-breadcrumb')).toHaveCount(5);
 await expect(section.locator('.ledger-kpis>div')).toHaveCount(15);
 await expect(section.locator('.dashboard-grid')).toHaveCount(0);
 const expected=[{"title":"United Arab Emirates","href":"/vk-gpi-mea-uae-2026-002/"},{"title":"Saudi Arabia","href":"/vk-gpi-mea-ksa-2026-001/"},{"title":"Qatar","href":"/vk-gpi-mea-qat-2026-004/"},{"title":"Singapore","href":"/pages/countries/singapore.html"},{"title":"India","href":"/vk-gpi-apac-ind-2026-005-v1/"}];
 for(const d of expected){
 const card=section.locator('.ledger-country').filter({has:page.locator('.ledger-tab a',{hasText:d.title})});
 await expect(card.locator('.ledger-tab a')).toHaveAttribute('href',d.href);
 await expect(card.locator('.ledger-primary')).toHaveAttribute('href',d.href);
 await expect(section.locator('.ledger-menu').getByRole('link',{name:d.title,exact:true})).toHaveAttribute('href',d.href);
 }
 const dir=process.env.GPIR_EXPANDED_SCREENSHOT_DIR||info.outputPath('country-stack');mkdirSync(dir,{recursive:true});
 const report=[];
 for(const width of (info.project.name==='desktop'?[1700,1200,700]:[390])){
 await page.setViewportSize({width,height:1000});
 await page.evaluate(()=>document.fonts.ready);
 const m=await section.evaluate(el=>({viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,sectionHeight:el.getBoundingClientRect().height,railWidth:el.querySelector('.ledger-stack').clientWidth,railScrollWidth:el.querySelector('.ledger-stack').scrollWidth,cardRows:new Set([...el.querySelectorAll('.ledger-country')].map(c=>Math.round(c.getBoundingClientRect().top))).size,columns:getComputedStyle(el.querySelector('.ledger-card')).gridTemplateColumns,targets:[...el.querySelectorAll('.ledger-tab a,.ledger-menu a,.ledger-actions a')].map(a=>a.getBoundingClientRect().height)}));
 expect(m.documentWidth).toBeLessThanOrEqual(m.viewport+1);
 expect(m.targets.every(n=>n>=44)).toBe(true);
 expect(m.columns.split(' ').length).toBe(width>1200?3:1);
 expect(m.cardRows).toBe(1);
 const alignment=await section.locator('.ledger-card').evaluateAll(cards=>cards.map(card=>{
   const timeline=card.querySelector('.ledger-timeline'),head=card.querySelector('.ledger-timeline-head span:last-child'),art=card.querySelector('.ledger-art');
   const range=document.createRange();range.selectNodeContents(head);
   const label=range.getBoundingClientRect(),tr=timeline.getBoundingClientRect(),ar=art.getBoundingClientRect(),hr=head.getBoundingClientRect();
   const desktop=getComputedStyle(art).display!=='none';
   const left=desktop?ar.left+ar.width*684/1540:hr.left;
   const right=desktop?tr.right:hr.right;
   return {leftInset:label.left-left,rightInset:right-label.right,centreError:Math.abs((label.left+label.right-left-right)/2)};
 }));
 for(const a of alignment){expect(a.leftInset).toBeGreaterThanOrEqual(-1);expect(a.rightInset).toBeGreaterThanOrEqual(-1);expect(a.centreError).toBeLessThan(5);}
 m.modernHeadingAlignment=alignment;
 if(width>1200){
   const descriptionBounds=await section.locator('.ledger-card').evaluateAll(cards=>cards.map(card=>{
     const art=card.querySelector('.ledger-art').getBoundingClientRect();
     const ivoryEnd=art.left+art.width*660/1540;
     const navyStart=art.left+art.width*684/1540;
     return [...card.querySelectorAll('.ledger-node')].map((node,i)=>{
       const p=node.querySelector('p'),range=document.createRange();range.selectNodeContents(p);
       const b=range.getBoundingClientRect();
       return {country:card.closest('.ledger-country').dataset.country,milestone:node.querySelector('strong').textContent,text:p.textContent,clearance:i<2?ivoryEnd-b.right:b.left-navyStart};
     });
   }));
   for(const card of descriptionBounds)for(const node of card){expect(node.text.trim().length).toBeGreaterThan(15);expect(node.clearance, node.country+' / '+node.milestone+' must clear the zigzag boundary').toBeGreaterThanOrEqual(0);}
   m.descriptionBounds=descriptionBounds;
 }
 expect(m.railScrollWidth).toBeGreaterThan(m.railWidth*4);
 const rail=section.locator('.ledger-stack');
 await rail.evaluate(el=>{el.scrollLeft=el.scrollWidth;});
 await expect.poll(()=>rail.evaluate(el=>el.scrollLeft)).toBeGreaterThan(m.railWidth*3);
 await rail.evaluate(el=>{el.scrollLeft=0;});
 await expect.poll(()=>rail.evaluate(el=>el.scrollLeft)).toBeLessThan(2);
 await section.screenshot({path:join(dir,'country-stack-'+width+'.png'),animations:'disabled'});
 if(width===1700){for(let i=0;i<5;i++){await rail.evaluate((el,index)=>{el.scrollLeft=el.children[index].offsetLeft-el.children[0].offsetLeft;},i);await expect.poll(()=>rail.evaluate((el,index)=>Math.abs(el.children[index].getBoundingClientRect().left-el.getBoundingClientRect().left),i)).toBeLessThan(3);await section.screenshot({path:join(dir,'country-stack-desktop-country-'+(i+1)+'.png'),animations:'disabled'});}}
 report.push(m);
 }
 writeFileSync(join(dir,'country-stack-'+info.project.name+'.json'),JSON.stringify(report,null,2));
});