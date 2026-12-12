import '../../../assets/js/gpir-visual-contract.js';
import satori from 'satori';
const themes = {
  risk: ['#47283e', '#f4b6a5', ['Risk', 'Controls', 'Resilience']],
  regulation: ['#243b53', '#e8c789', ['Authority', 'Policy', 'Implementation']],
  currency: ['#193f48', '#8de0ce', ['Issuance', 'Transfer', 'Settlement']],
  commercial: ['#283c60', '#a9c8f5', ['Business', 'Payment', 'Beneficiary']],
  network: ['#142e49', '#e8c789', ['Origin', 'Payment rail', 'Destination']]
};
export function visualTheme(context = '') {
  return globalThis.GPIRVisualContract.selectTemplate(context);
}
const node = (type, style, children) => ({type, props:{style, children}});
export async function renderVisualTemplate(context, fonts) {
  const [background, accent, labels] = themes[visualTheme(context)];
  if (!Array.isArray(fonts) || !fonts.length) throw new Error('Approved local font required');
  return satori(node('div',{display:'flex',flexDirection:'column',width:432,height:132,background,color:'#ffffff',padding:24,justifyContent:'space-between'},[
    node('div',{display:'flex',fontSize:14,color:accent,letterSpacing:2},'GPIR / CONCEPTUAL INTELLIGENCE'),
    node('div',{display:'flex',alignItems:'center',justifyContent:'space-between'},labels.flatMap((label,i)=>[
      ...(i ? [node('div',{display:'flex',width:18,height:2,flexShrink:0,background:accent},'')] : []),
      node('div',{display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',width:112,height:72,flexShrink:0,border:'1px solid '+accent,borderRadius:12,fontSize:15},label)
    ])),
    node('div',{display:'flex',fontSize:12,color:accent},'Illustrative framework · not a verified transaction flow')
  ]),{width:480,height:180,fonts});
}

// Approved editorial framework only; no external content or inferred statistics.
export async function renderEditorialFramework(publication, fonts) {
  if(publication?.status!=='APPROVED_PUBLIC_BLOG'||publication.accessClass!=='PUBLIC')throw new Error('BLOG_PUBLIC_APPROVAL_REQUIRED');
  if(!Array.isArray(fonts)||!fonts.length)throw new Error('Approved local font required');
  const v=publication.visualFramework;
  if(!v||typeof v.title!=='string'||v.title.length>110||!Array.isArray(v.nodes)||v.nodes.length<2||v.nodes.length>6||v.nodes.some(n=>typeof n.heading!=='string'||n.heading.length>55||typeof n.text!=='string'||n.text.length>180))throw new Error('BLOG_VISUAL_FRAMEWORK_INVALID');
  const [background,accent]=themes[visualTheme(publication)];
  const rows=[];
  for(let i=0;i<v.nodes.length;i+=2){rows.push(node('div',{display:'flex',gap:16},v.nodes.slice(i,i+2).map((n,j)=>node('div',{display:'flex',flexDirection:'column',flex:1,minWidth:0,padding:18,border:'1px solid '+accent,borderRadius:12,background:'#ffffff',color:'#142943',gap:8},[node('div',{display:'flex',color:'#76551f',fontSize:16},String(i+j+1).padStart(2,'0')),node('div',{display:'flex',fontSize:24,fontWeight:400},n.heading),node('div',{display:'flex',fontSize:18,lineHeight:1.35},n.text)]))));}
  const height=170+Math.ceil(v.nodes.length/2)*220;
  return satori(node('div',{display:'flex',flexDirection:'column',width:960,height,background,color:'#ffffff',padding:28,gap:16},[node('div',{display:'flex',fontSize:18,color:accent,letterSpacing:2},'GPIR INSIGHTS / EDITORIAL INTELLIGENCE'),node('div',{display:'flex',fontSize:32},v.title),...rows,node('div',{display:'flex',fontSize:16,color:accent},'Conceptual editorial framework · not measured performance')]),{width:960,height,fonts});
}

// Evidence-specific layouts. No generic poster fallback.
import {selectComposition} from './m44-visual-composition.mjs';
export async function renderPublishedIntelligence(record, fonts) {
  if(record?.status!=='GPIR_CLASSIFIED'||(record.publicationStatus!=null&&record.publicationStatus!=='approved')||!['CONTENT_VERIFIED','SOURCE_VERIFIED'].includes(record.contentStatus)||record.dataClass||!globalThis.GPIRVisualContract.recordKey(record))throw Error('PUBLIC_INTELLIGENCE_APPROVAL_REQUIRED');
  if(!Array.isArray(fonts)||!fonts.length)throw Error('Approved local font required');
  const c=selectComposition(record);
  if(!c)throw Error('NO_ANALYTICAL_COMPOSITION');
  const ink='#142b42', gold='#ad843a', muted='#526579', pale='#f2f4f4', white='#ffffff';
  const box=(style,children)=>node('div',{display:'flex',...style},children);
  const text=(value,size,style={})=>box({fontSize:size,lineHeight:1.25,color:ink,flexShrink:0,...style},value);
  const shorten=(s,n)=>s.length<=n?s:s.slice(0,n-1).replace(/\s+\S*$/,'')+'…';
  const label=(s)=>text(s,17,{color:gold,letterSpacing:1.2});
  let content;
  if(c.kind==='relationship'){
    const entity=item=>box({width:330,minHeight:110,alignItems:'center',justifyContent:'center',
      background:ink,borderRadius:18,padding:18},text(item.label,34,{textAlign:'center',color:white,maxWidth:330}));
    content=box({flexDirection:'column',gap:22},[
      box({alignItems:'center',justifyContent:'space-between'},[
        entity(c.items[0]),
        box({width:146,alignItems:'center',justifyContent:'center',gap:8},[
          box({width:34,height:2,background:gold}),text('+',40,{color:gold}),box({width:34,height:2,background:gold})
        ]),
        entity(c.items[1])
      ]),
      box({flexDirection:'column',background:pale,padding:20,borderRadius:12,gap:8},[
        label('JOINT INITIATIVE'),text(c.caption,32,{maxWidth:880})
      ])
    ]);
  }else if(c.kind==='comparison'){
    const panels=c.items.map((item,i)=>box({width:334,minHeight:185,flexDirection:'column',
      borderTop:'5px solid '+(i?gold:ink),background:pale,borderRadius:12,padding:20,gap:10},[
      label(item.label.toUpperCase()),text(item.text,27,{maxWidth:334})
    ]));
    content=box({alignItems:'center',justifyContent:'space-between'},[
      panels[0],box({width:138,justifyContent:'center'},text(c.caption,22,{textAlign:'center',color:gold})),panels[1]
    ]);
  }else if(c.kind==='implication'){
    content=box({alignItems:'center',gap:20},[
      box({width:312,minHeight:182,flexDirection:'column',background:pale,padding:24,gap:14},[label('REPORTED CONTEXT'),text(c.items[0].text,25,{maxWidth:312})]),
      box({width:164,flexDirection:'column',alignItems:'center',gap:8},[text(c.caption,18,{textAlign:'center',color:gold}),text('→',54,{color:gold})]),
      box({width:312,minHeight:182,flexDirection:'column',background:ink,padding:24,gap:14},[text('REPORTED OUTCOME',17,{color:'#e8c789'}),text(c.items[1].text,25,{color:white,maxWidth:312})])
    ]);
  }else{
    content=box({flexDirection:'column',gap:14},c.items.map(item=>box({alignItems:'flex-start',gap:20},[
      box({width:142,flexShrink:0,padding:10,background:ink,borderRadius:8},text(item.label,18,{color:white})),
      box({width:14,height:14,borderRadius:7,background:gold,marginTop:12,flexShrink:0}),
      box({width:710,flexDirection:'column',borderBottom:'1px solid #d8e0e4',paddingBottom:10},text(shorten(item.text,160),22,{maxWidth:710}))
    ])));
  }
  const height=c.kind==='chronology'?760:660;
  const headings={relationship:'JOINT INITIATIVE',comparison:'REPORTED DISTINCTION',implication:'REPORTED RELATIONSHIP',chronology:'VERIFIED DEVELOPMENTS'};
  const svg=await satori(box({width:928,height:height-72,flexDirection:'column',padding:36,background:white,justifyContent:'space-between',fontFamily:fonts[0].name},[
    box({justifyContent:'space-between',alignItems:'center',borderBottom:'2px solid '+gold,paddingBottom:14},[label('GPIR / '+headings[c.kind]),text(String(record.publishedAt||record.publicationDate||'').slice(0,10),18,{color:muted})]),
    text(shorten(c.title,140),39,{maxWidth:928}),
    content,
    box({flexDirection:'column',gap:6,borderTop:'1px solid #bac9d2',paddingTop:14},[text('SOURCE  /  '+shorten(c.source,80),18,{color:ink}),text(c.evidence||'Verified dated developments · excerpts from source evidence',16,{color:muted})])
  ]),{width:1000,height,fonts});
  return svg;
}
