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
