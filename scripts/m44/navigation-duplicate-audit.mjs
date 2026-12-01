import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve, dirname } from 'node:path'

const decode = s => String(s ?? '').replace(/&amp;/g, '&').replace(/&#39;/g, "'")
  .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const tokens = title => [...new Set(decode(title).toLowerCase().replace(/[^a-z0-9]+/g, ' ')
  .split(/\s+/).filter(t => t.length > 2 && ![
    'global','cross','border','dashboard','research','industry','chapter','approved',
    'money','movement','payments','payment','overview','flows','market','markets'
  ].includes(t)))]
const extracts = html => [...html.matchAll(/<section class="gpir-approved-taxonomy-section" aria-label="([^"]+)">([\s\S]*?)<\/section>/g)]
  .map(m => ({section:decode(m[1]),entries:[...m[2].matchAll(/<a href="([^"]+)"><strong>([^<]+)<\/strong>/g)]
    .map(a=>({href:a[1],title:decode(a[2])}))}))

// M44 recommendation only: no page mutation, route deletion, or CMS write.
export function detectNavigationDuplicates(html, approvedRoutes) {
  const approved = new Set(approvedRoutes)
  const candidates=[]
  for(const section of extracts(html)){
    const published=section.entries.filter(e=>approved.has(e.href))
    const research=section.entries.filter(e=>!approved.has(e.href) && (
      e.href.startsWith('/pages/chapters/') || /-research-fintechoisis\/$/.test(e.href)))
    for(const item of research)for(const dashboard of published){
      const a=tokens(item.title),b=tokens(dashboard.title)
      const overlap=a.filter(t=>b.includes(t))
      const similarity=overlap.length / Math.max(1,Math.min(a.length,b.length))
      const b2bTrade=/b2b|trade/i.test(section.section) &&
        /(?:trade|b2b)/i.test(item.title) && /b2b/i.test(dashboard.title)
      if(similarity<0.5 && !b2bTrade)continue
      candidates.push({
        section:section.section,
        research:{title:item.title,href:item.href},
        dashboard:{title:dashboard.title,href:dashboard.href},
        matchingTerms:overlap,
        reason:b2bTrade ? 'B2B_TRADE_RESEARCH_DASHBOARD_OVERLAP' : 'TOPIC_OVERLAP',
        decision:'OWNER_REVIEW',
        approvalRequired:true,
        proposedAction:'Evaluate one primary dashboard entry; retain research with an accessible related-research link.',
        mutationsApplied:0
      })
    }
  }
  return candidates
}
if(process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)){
  const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..')
  const html=readFileSync(resolve(root,'index.html'),'utf8')
  const routes=JSON.parse(readFileSync(resolve(root,'routes.json'),'utf8')).routes
  const ids=new Set(JSON.parse(readFileSync(resolve(root,'assets/data/approved-dashboard-catalog.json'),'utf8')).identities)
  const report={kind:'M44_NAVIGATION_DUPLICATE_RECOMMENDATIONS',mode:'READ_ONLY',
    approvalRequired:true,candidates:detectNavigationDuplicates(html,routes.filter(r=>ids.has(r.identity)).map(r=>r.route))}
  process.stdout.write(JSON.stringify(report)+'\n')
}
