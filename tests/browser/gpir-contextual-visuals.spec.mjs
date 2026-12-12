import {test,expect} from '@playwright/test';
test('published visual identity upgrades existing graphic while unlisted records retain fallback',async({page})=>{
 const key=JSON.stringify(['fixture-1','Governed record']);
 const asset='/assets/images/intelligence/contextual/0123456789abcdef01234567.svg';
 const fallback='/assets/images/intelligence/templates/network.svg';
 await page.route('**/assets/data/gpir-contextual-visuals.json',route=>route.fulfill({json:{version:'M44-CONTEXTUAL-1',entries:[{key,asset}]}}));
 await page.route('**'+asset,route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="570"><rect width="1000" height="570" fill="#142e49"/></svg>'}));
 await page.goto('/pages/research/blog.html');
 await page.addScriptTag({url:'/assets/js/gpir-visual-contract.js'});
 await page.evaluate(({key,fallback})=>{
  for(const [id,k] of [['contextual-test',key],['fallback-test',JSON.stringify(['other','Other record'])]]){
   const img=document.createElement('img');img.id=id;img.dataset.gpirVisualKey=k;img.src=fallback;img.style.width='100%';img.style.maxWidth='240px';document.body.append(img);
  }
 },{key,fallback});
 await expect(page.locator('#contextual-test')).toHaveAttribute('data-gpir-visual-origin','SATORI_CONTEXTUAL');
 await expect(page.locator('#contextual-test')).toHaveAttribute('src',asset);
 await expect(page.locator('#fallback-test')).toHaveAttribute('src',fallback);
 expect(await page.locator('#contextual-test').evaluate(img=>img.naturalWidth>0&&img.getBoundingClientRect().width<=innerWidth)).toBeTruthy();
});
