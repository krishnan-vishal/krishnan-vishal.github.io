import satori from 'satori';
const themes = {
  risk: ['#47283e', '#f4b6a5', ['Risk', 'Controls', 'Resilience']],
  regulation: ['#243b53', '#e8c789', ['Authority', 'Policy', 'Implementation']],
  currency: ['#193f48', '#8de0ce', ['Issuance', 'Transfer', 'Settlement']],
  commercial: ['#283c60', '#a9c8f5', ['Business', 'Payment', 'Beneficiary']],
  network: ['#142e49', '#e8c789', ['Origin', 'Payment rail', 'Destination']]
};
export function visualTheme(category = '') {
  const c = String(category).toLowerCase();
  return /fraud|cyber|risk/.test(c) ? 'risk' : /regulat|licen|compliance/.test(c) ? 'regulation' : /stablecoin|digital currenc|cbdc/.test(c) ? 'currency' : /corporate|b2b|commercial|deal/.test(c) ? 'commercial' : 'network';
}
const node = (type, style, children) => ({type, props:{style, children}});
export async function renderVisualTemplate(category, fonts) {
  const [background, accent, labels] = themes[visualTheme(category)];
  if (!Array.isArray(fonts) || !fonts.length) throw new Error('Approved local font required');
  return satori(node('div',{display:'flex',flexDirection:'column',width:'100%',height:'100%',background,color:'#ffffff',padding:24,justifyContent:'space-between'},[
    node('div',{display:'flex',fontSize:14,color:accent,letterSpacing:2},'GPIR / CONCEPTUAL INTELLIGENCE'),
    node('div',{display:'flex',alignItems:'center',justifyContent:'space-between'},labels.flatMap((label,i)=>[
      ...(i ? [node('div',{display:'flex',width:24,height:2,background:accent},'')] : []),
      node('div',{display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',width:126,height:72,border:'1px solid '+accent,borderRadius:12,fontSize:15},label)
    ])),
    node('div',{display:'flex',fontSize:12,color:accent},'Illustrative framework · not a verified transaction flow')
  ]),{width:480,height:180,fonts});
}
