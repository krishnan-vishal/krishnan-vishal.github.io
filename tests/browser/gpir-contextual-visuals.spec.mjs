import {test,expect} from '@playwright/test';
test('published contextual graphic supplements the original without replacement or unsolicited expansion',async({page})=>{
 const key=JSON.stringify(['fixture-1','Governed record']);
 const asset='/assets/images/intelligence/contextual/0123456789abcdef01234567.svg';
 const fallback='/assets/images/intelligence/templates/network.svg';
 await page.route('**/assets/data/gpir-contextual-visuals.json',route=>route.fulfill({json:{version:'M44-CONTEXTUAL-1',entries:[{key,asset,description:'Approved contextual evidence for this publication.'}]}}));
 await page.route('**'+asset,route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="570"><rect width="1000" height="570" fill="#142e49"/></svg>'}));
 await page.goto('/pages/research/blog.html');
 await page.addScriptTag({url:'/assets/js/gpir-visual-contract.js'});
 await page.evaluate(({key,fallback})=>{
  for(const [id,k] of [['contextual-test',key],['fallback-test',JSON.stringify(['other','Other record'])]]){
   const img=document.createElement('img');img.id=id;img.dataset.gpirVisualKey=k;img.src=fallback;img.style.width='100%';img.style.maxWidth='240px';document.body.append(img);
  }
 },{key,fallback});
 const supplement=page.locator('#contextual-test + details.gpir-contextual-supplement');
 await expect(supplement).toHaveCount(1);
 await expect(supplement).not.toHaveAttribute('open','');
 await expect(supplement.locator('img')).toHaveCount(0);
 await expect(page.locator('#contextual-test')).toHaveAttribute('src',fallback);
 await expect(page.locator('#fallback-test')).toHaveAttribute('src',fallback);
 await expect(page.locator('#fallback-test + details.gpir-contextual-supplement')).toHaveCount(0);
 await supplement.locator('summary').click();
 await expect(supplement.locator('img')).toHaveAttribute('src',asset);
 await expect(supplement.getByText('Approved contextual evidence for this publication.',{exact:true})).toBeVisible();
 await expect.poll(()=>supplement.locator('img').evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
 expect(await supplement.locator('img').evaluate(img=>img.getBoundingClientRect().width<=innerWidth)).toBeTruthy();
 await supplement.locator('summary').click();
 await expect(page.locator('#contextual-test')).toHaveAttribute('src',fallback);
});

test('OpenUI explores a released analytical SVG and preserves its source link', async ({page}) => {
  await page.goto('/pages/research/blog.html');
  await page.addScriptTag({url:'/assets/js/gpir-visual-contract.js'});
  const receipt = await page.evaluate(async () => {
    const index = await (await fetch('/assets/data/gpir-contextual-visuals.json')).json();
    const entry = index.entries.find(item => item.analysis?.items.every(value => value.text));
    const marker = document.createElement('img');
    marker.id = 'analytical-receipt';
    marker.dataset.gpirVisualKey = entry.key;
    document.body.append(marker);
    return entry;
  });
  const panel = page.locator('#analytical-receipt + details');
  await panel.getByText('Explore the evidence').click();
  await expect.poll(() => panel.locator('img').evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  await panel.getByRole('button', {name:'Open interactive analysis'}).click();
  const item = receipt.analysis.items[1];
  const button = panel.getByRole('button', {name:item.label, exact:true});
  await button.focus();
  await button.press('Enter');
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByText(item.text, {exact:true})).toBeVisible();
  await expect(panel.getByRole('link', {name:receipt.analysis.source})).toHaveAttribute('href', receipt.analysis.sourceUrl);
  await expect(panel.locator('svg').first()).toBeVisible();
});


test('fresh governed evidence is interactive without an indexed asset or static release', async ({page}) => {
 await page.route('**/assets/data/gpir-contextual-visuals.json',route=>route.fulfill({json:{version:'M44-CONTEXTUAL-1',entries:[]}}));
 await page.goto('/pages/research/blog.html');
 await page.addScriptTag({url:'/assets/js/gpir-visual-contract.js'});
 const accepted = await page.evaluate(() => {
   const record={id:'live-visual-fixture',title:'Settlement liquidity implications',status:'GPIR_CLASSIFIED',
     contentStatus:'SOURCE_VERIFIED',summary:'Higher funding costs could lead to increased liquidity management expenses for payment providers.',
     source:{name:'Fixture authority',url:'https://example.org/evidence'}};
   const result=[];
   for(const [id,value] of [['live-evidence',record],['unapproved-evidence',{...record,id:'draft',publicationStatus:'draft'}],['metadata-evidence',{...record,id:'metadata',contentStatus:'APPROVED_METADATA'}],['mismatch-evidence',{...record,id:'mismatch'}]]){
     const marker=document.createElement('img');marker.id=id;
     marker.dataset.gpirVisualKey=GPIRVisualContract.recordKey(id==='mismatch-evidence'?record:value);
     result.push(GPIRVisualContract.registerGovernedRecord(marker,value));
     document.body.append(marker);
   }
   return result;
 });
 expect(accepted).toEqual([true,false,false,false]);
 const panel=page.locator('#live-evidence + details');
 await panel.getByText('Explore the evidence').click();
 await expect(panel).toHaveAttribute('data-gpir-visual-origin','GOVERNED_LIVE_ANALYSIS');
 await expect(panel.locator('img')).toHaveCount(0);
 await panel.getByRole('button',{name:'Open interactive analysis'}).click();
 await expect(panel.locator('svg').first()).toBeVisible();
 await panel.getByRole('button',{name:'Reported outcome',exact:true}).click();
 await expect(panel.getByText('increased liquidity management expenses for payment providers.',{exact:true})).toBeVisible();
 await expect(panel.getByRole('link',{name:'Fixture authority'})).toHaveAttribute('href','https://example.org/evidence');
 for(const id of ['unapproved-evidence','metadata-evidence','mismatch-evidence'])
   await expect(page.locator('#'+id+' + details')).toHaveCount(0);
});
