import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {renderEditorialFramework} from './m44-visual-renderer.mjs';
const root=new URL('../../../',import.meta.url);
const manifest=JSON.parse(await readFile(new URL('scripts/m44/blogger-approved-publications.json',root),'utf8'));
const fonts=[{name:'Noto Sans',data:await readFile(process.env.GPIR_RENDER_FONT),weight:400,style:'normal'}];
const target=new URL('assets/images/intelligence/editorial/',root);
await mkdir(target,{recursive:true});
for(const p of manifest){
 if(p.status!=='APPROVED_PUBLIC_BLOG'||p.accessClass!=='PUBLIC'||!p.visualFramework)continue;
 const key=createHash('sha256').update(JSON.stringify(p.visualFramework)).digest('hex').slice(0,24);
 const svg=await renderEditorialFramework(p,fonts);
 if(!svg.startsWith('<svg')||!svg.includes('</svg>')||/<script|<foreignObject|onload\s*=/i.test(svg))throw Error('Invalid editorial SVG');
 await writeFile(new URL(key+'.svg',target),svg);
 console.log('SATORI_EDITORIAL_RENDERED',p.publicationId,key);
}
