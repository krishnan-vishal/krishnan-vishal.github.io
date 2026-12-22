import {test,expect} from '@playwright/test';
import {createHash} from 'node:crypto';
import {mkdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';

const blog='https://gpirinsights.blogspot.com';
const article=blog+'/2026/12/welcome-to-gpir-insights.html';
const cssPath='/assets/css/gpir-blogger-brand-parity.css';
const approvedPublications=JSON.parse(await readFile(new URL('../../scripts/m44/blogger-approved-publications.json',import.meta.url),'utf8'));

test('GPIR official publication index renders verified records, canonical identity and valid navigation',async({page},info)=>{
 await page.goto('/');
 const footerBlog=page.locator('a[aria-label="GPIR Insights — Official Blog"]');
 await expect(footerBlog).toHaveAttribute('href','/pages/research/blog.html');
 const trustAssurance=page.locator('#footer-trust-assurance');
 await expect(trustAssurance.getByRole('heading',{name:'International Trust & Assurance'})).toBeVisible();
 const isoTrustLink=trustAssurance.getByRole('link',{name:/ISO standards alignment/});
 const gdprTrustLink=trustAssurance.getByRole('link',{name:/GDPR privacy review/});
 const scorecardTrustLink=trustAssurance.getByRole('link',{name:'View OpenSSF Scorecard assessment'});
 await expect(isoTrustLink).toHaveAttribute('href','/pages/trust/#alignment-heading');
 await expect(gdprTrustLink).toHaveAttribute('href','/pages/trust/#data-heading');
 await expect(scorecardTrustLink).toHaveAttribute('href','https://scorecard.dev/viewer/?uri=github.com/krishnan-vishal/krishnan-vishal.github.io');
 await expect(scorecardTrustLink.locator('img.footer-trust-scorecard-badge')).toHaveAttribute('src','https://api.scorecard.dev/projects/github.com/krishnan-vishal/krishnan-vishal.github.io/badge');
 await expect(trustAssurance.getByRole('link',{name:'View International Trust Centre evidence'})).toHaveAttribute('href','/pages/trust/');
 await expect(scorecardTrustLink.locator('img.footer-trust-scorecard-badge')).toHaveCount(1);
 if(new URL(page.url()).hostname!=='fintechoisis.com'){
  await expect(trustAssurance.locator('.footer-trust-link')).toHaveCount(3);
  await expect(isoTrustLink).toHaveAccessibleDescription('ISO institutional seat: Switzerland');
  await expect(gdprTrustLink).toHaveAccessibleDescription('GDPR jurisdiction: European Union');
  await expect(scorecardTrustLink).toHaveAccessibleDescription('OpenSSF: US-based Linux Foundation project');
  await expect(trustAssurance.locator('.footer-trust-flag')).toHaveCount(3);
  expect(await trustAssurance.evaluate(element=>element.previousElementSibling?.classList.contains('footer-top'))).toBeTruthy();
  const top=page.locator('#footer .footer-top');
  expect(await trustAssurance.evaluate((element,footerTop)=>Math.abs(element.getBoundingClientRect().width-footerTop.getBoundingClientRect().width)<2,await top.elementHandle())).toBeTruthy();
  if(info.project.name==='mobile')await page.locator('.nav-toggle').click();
  await page.locator('#main-nav > ul > .nav-item-mega:first-child > .nav-mega-trigger').click();
  const trustMenu=page.locator('#gpir-trust-menu');
  await expect(trustMenu).toBeVisible();
  await expect(trustMenu.getByRole('link',{name:/International Trust Centre/})).toHaveAttribute('href','/pages/trust/');
  if(info.project.name==='mobile')await page.locator('.nav-toggle').click();
  else await page.keyboard.press('Escape');
 }
 if(info.project.name==='desktop'){
  const assuranceHeight=await trustAssurance.evaluate(element=>element.getBoundingClientRect().height);
  expect(assuranceHeight).toBeGreaterThanOrEqual(100);
  expect(assuranceHeight).toBeLessThanOrEqual(140);
 }
 await expect(page.locator('#footer #footer-visitor-count')).toBeVisible();
 await expect(page.locator('#footer #footer-follower-count')).toBeVisible();
 await expect(page.locator('#footer #footer-currency-select')).toBeVisible();
 await expect(page.locator('#footer #footer-language-select')).toBeVisible();
 await expect(page.locator('#footer .back-top')).toBeVisible();
 await expect(page.locator('#footer .footer-legal-links a[href="/pages/trust/"]')).toHaveText('Trust Centre');
 await page.setViewportSize({width:768,height:900});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
 await page.setViewportSize({width:390,height:844});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
 await expect(trustAssurance).toBeVisible();
 if(new URL(page.url()).hostname!=='fintechoisis.com'){
  for(const width of [768,390,320]){
   await page.setViewportSize({width,height:900});
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
   for(const card of await trustAssurance.locator('.footer-trust-link').all()){
    await expect(card).toBeVisible();
    expect(await card.evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBeTruthy();
   }
  }
 }
 await page.locator('#footer .footer-legal-links a[href="/pages/trust/"]').click();
 await expect(page.getByRole('heading',{name:'International Trust Centre',level:1})).toBeVisible();
 await expect(page.getByRole('table').getByRole('row',{name:/GDPR and data protection/})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
 await page.goto('/');
 const footerBlogAfterReturn=page.locator('a[aria-label="GPIR Insights — Official Blog"]');
 await expect(footerBlogAfterReturn).toHaveAttribute('href','/pages/research/blog.html');
 await page.goto('/pages/research/blog.html');
 await expect(page.locator('.identity strong')).toHaveText('FINTECHOISIS');
 await expect(page.locator('.identity b')).toHaveText('GPIR');
 await expect(page.locator('#status')).toContainText('Verified publication index');
 await expect(page.locator('#editions article').first()).toBeVisible();
 const links=await page.locator('#editions article h2 a').evaluateAll(a=>a.map(x=>x.href));
 expect(links).toContain(article);
 expect(new Set(links).size).toBe(links.length);
 const intro=page.locator('#editions article[data-intro]');
 await expect(intro).toHaveCount(1);
 const introGap=await intro.evaluate(card=>card.getBoundingClientRect().bottom-card.querySelector('.read-link').getBoundingClientRect().bottom);
 expect(introGap).toBeLessThan(40);
 if(links.length>1)await expect(page.locator('#editions article[data-featured]')).toHaveCount(1);
 const visuals=page.locator('#editions article img');
 for(const visual of await visuals.all()){
  await expect(visual).toBeVisible();
  await expect.poll(()=>visual.evaluate(img=>img.complete&&img.naturalWidth>0)).toBeTruthy();
 }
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
 const surfaces=[['home',blog+'/'],['article',article]];
 let featured;
 for(const [name,url] of surfaces){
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
  if(name==='home'){
   const featuredTitle=page.locator('.FeaturedPost .big-post-title').getByRole('heading');
   await expect(featuredTitle).toBeVisible();
   const title=(await featuredTitle.innerText()).trim();
   const approved=approvedPublications.filter(p=>p.title===title&&p.accessClass==='PUBLIC'&&p.status==='APPROVED_PUBLIC_BLOG');
   expect(approved,'The featured heading must identify one approved public publication').toHaveLength(1);
   expect(approved[0].publicationId).toBeTruthy();
   const link=featuredTitle.getByRole('link');
   await expect(link).toHaveAttribute('href',/\S/);
   const target=new URL(await link.getAttribute('href'),blog);
   expect(target.origin).toBe(blog);
   expect(target.pathname).toMatch(/^\/\d{4}\/\d{2}\/[^/]+\.html$/);
   featured={...approved[0],url:target.origin+target.pathname};
   if(featured.url!==article)surfaces.push(['featured',featured.url]);
   await expect(page.locator('.FeaturedPost .big-post-title')).toHaveCSS('background-color','rgb(15, 31, 58)');
   await expect(page.locator('.FeaturedPost .snippet-item')).toBeVisible();
  }else{
   // Native titles are hidden on article pages; verify the visible editorial h2.
   const title=page.locator('.post-body article').getByRole('heading',{name:name==='article'?'Welcome to GPIR Insights':featured.title,exact:true,level:2});
   await expect(title).toBeVisible();
   if(url===featured.url){
    expect(current.pathname).toBe(new URL(featured.url).pathname);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href',featured.url);
    const identity='GPIR-ID-'+createHash('sha256').update(featured.publicationId).digest('hex').slice(0,24);
    const post=page.locator('.post-outer').filter({has:title});
    await expect(post.locator('a[href="'+blog+'/search/label/'+identity+'"]').first()).toBeAttached();
   }
  }
  if(name==='article'){
   await expect(page.locator('.post-body article').getByRole('heading',{name:'What we cover',exact:true})).toBeVisible();
   await expect(page.locator('.post-body article').getByRole('link',{name:'Explore original GPIR research →'})).toHaveAttribute('href','https://fintechoisis.com/');
  }
  await expect.poll(()=>page.evaluate(()=>getComputedStyle(document.body).backgroundColor)).toBe('rgb(252, 250, 245)');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
  await page.screenshot({path:join(dir,'blogger-'+name+'-'+info.project.name+'.png'),fullPage:true});
 }
 expect(stylesheetRequests).toBeGreaterThan(0);
});
