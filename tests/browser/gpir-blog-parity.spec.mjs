import {test,expect} from '@playwright/test';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';

const blog='https://gpirinsights.blogspot.com';
const article=blog+'/2026/12/welcome-to-gpir-insights.html';
const cssPath='/assets/css/gpir-blogger-brand-parity.css';
test('GPIR official publication index renders verified records, canonical identity and valid navigation',async({page},info)=>{
 await page.goto('/pages/research/blog.html');
 await expect(page.locator('.identity strong')).toHaveText('FINTECHOISIS');
 await expect(page.locator('.identity b')).toHaveText('GPIR');
 await expect(page.locator('#status')).toContainText('Verified publication index');
 await expect(page.locator('#editions article').first()).toBeVisible();
 const links=await page.locator('#editions article h2 a').evaluateAll(a=>a.map(x=>x.href));
 expect(links).toContain(article);
 expect(new Set(links).size).toBe(links.length);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
 const dir=process.env.GPIR_EXPANDED_SCREENSHOT_DIR||info.outputDir;
 await mkdir(dir,{recursive:true});
 await page.screenshot({path:join(dir,'gpir-blog-index-'+info.project.name+'.png'),fullPage:true});
});
test('Blogger native homepage and article load central stylesheet and preserve publication rendering',async({page,request},info)=>{
 const candidate=await request.get(cssPath);
 expect(candidate.ok()).toBeTruthy();
 const css=await candidate.text();
 // Test candidate CSS on the actual public native theme, without mutating production.
 let stylesheetRequests=0;
 await page.route('https://fintechoisis.com'+cssPath+'*',async route=>{stylesheetRequests++;await route.fulfill({status:200,contentType:'text/css',body:css,headers:{'access-control-allow-origin':'*'}})});
 const dir=process.env.GPIR_EXPANDED_SCREENSHOT_DIR||info.outputDir;
 await mkdir(dir,{recursive:true});
 for(const [name,url] of [['home',blog+'/'],['article',article]]){
  const response=await page.goto(url,{waitUntil:'domcontentloaded'});
  const current=new URL(page.url());
  const status=response?.status();
  const challengeHost=(current.hostname==='google.com'||current.hostname.endsWith('.google.com'))&&current.pathname.startsWith('/sorry/');
  const challengeText=await page.getByText('Our systems have detected unusual traffic from your computer network',{exact:false}).count();
  if((status===429||status===403||challengeHost)&&challengeText){
   const reason='EXTERNAL_BLOGGER_ACCESS_BLOCKED: '+name+' '+info.project.name+' HTTP '+status;
   await info.attach('external-access-blocked',{body:JSON.stringify({status:'UNVERIFIED_EXTERNAL_RESTRICTION',surface:name,device:info.project.name,httpStatus:status,requestedUrl:url,finalOrigin:current.origin},null,2),contentType:'application/json'});
   await page.screenshot({path:join(dir,'blogger-'+name+'-'+info.project.name+'-external-block.png'),fullPage:true});
   console.warn(reason);
   test.skip(true,reason);
  }
  expect(response?.ok(),'Blogger must return a successful reader response').toBeTruthy();
  expect(current.origin,'Blogger must serve the official reader origin').toBe(blog);
  await expect(page.locator('link[rel="stylesheet"][href*="gpir-blogger-brand-parity.css"]')).toHaveCount(1);
  // Native title is deliberately hidden on the article; the editorial h2 must be visible.
  const title=name==='article'?page.locator('.post-body article').getByRole('heading',{name:'Welcome to GPIR Insights',exact:true,level:2}):page.locator('.FeaturedPost .big-post-title').getByRole('heading',{name:'Welcome to GPIR Insights',exact:true});
  await expect(title).toBeVisible();
  if(name==='home'){
   await expect(page.locator('.FeaturedPost .big-post-title')).toHaveCSS('background-color','rgb(15, 31, 58)');
   await expect(page.locator('.FeaturedPost .snippet-item')).toBeVisible();
  }else{
   await expect(page.locator('.post-body article').getByRole('heading',{name:'What we cover',exact:true})).toBeVisible();
   await expect(page.locator('.post-body article').getByRole('link',{name:'Explore original GPIR research →'})).toHaveAttribute('href','https://fintechoisis.com/');
  }
  await expect.poll(()=>page.evaluate(()=>getComputedStyle(document.body).backgroundColor)).toBe('rgb(252, 250, 245)');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
  await page.screenshot({path:join(dir,'blogger-'+name+'-'+info.project.name+'.png'),fullPage:true});
 }
 expect(stylesheetRequests).toBeGreaterThan(0);
});
