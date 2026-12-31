// One permanent, compact master index; individual signed child records remain
// authoritative and independent. The manifest never embeds profile bodies.
// Changes to this shared contract require paired Primary and BCP deployments.
export const expertMasterIdentity = 'gpir:domain-experts:master'
export const expertMasterPrimaryKey = 'gpir-expert-master:whos-who'
export const expertMasterSecondaryKey = 'bcp:expert-master:whos-who'
const SHA = /^[a-f0-9]{64}$/
const ID = /^gpir-expert:[a-f0-9]{32}$/
const title = 'Who’s Who — Global Domain Experts'
const route = '/pages/intelligence/domain-experts.html'
export function masterMembers(children) {
  const ids = new Set()
  return children.map(({id,state,revision,releaseThrough,digest}) => {
    if (!ID.test(id) || ids.has(id) || !SHA.test(digest) ||
        !Number.isFinite(Date.parse(revision)) ||
        !['PUBLIC','ARCHIVED'].includes(state) ||
        (state === 'PUBLIC' ? !/^\d{4}-\d{2}-\d{2}$/.test(releaseThrough) : releaseThrough !== null))
      throw Error('EXPERT_MASTER_INVALID_CHILD')
    ids.add(id)
    return {id,state,revision,releaseThrough,digest}
  }).sort((a,b)=>a.id.localeCompare(b.id,'en'))
}
export function expertMaster(generation,members,digest) {
  const p={kind:'gpir-expert-master',publicationId:expertMasterIdentity,title,route,accessClass:'ENTITLED',
    generation,childCount:members.length,publishedCount:members.filter(x=>x.state==='PUBLIC').length,childrenDigest:digest}
  if(!validExpertMaster(p)) throw Error('EXPERT_MASTER_INVALID')
  return p
}
export function validExpertMaster(p) {
  return Boolean(p && p.kind==='gpir-expert-master' && p.publicationId===expertMasterIdentity &&
    p.title===title && p.route===route && p.accessClass==='ENTITLED' &&
    typeof p.generation==='string' && /^[1-9]\d{0,19}$/.test(p.generation) &&
    Number.isSafeInteger(p.childCount) && p.childCount>=0 &&
    Number.isSafeInteger(p.publishedCount) && p.publishedCount>=0 && p.publishedCount<=p.childCount &&
    typeof p.childrenDigest==='string' && SHA.test(p.childrenDigest) &&
    Object.keys(p).length===9)
}
