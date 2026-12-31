export type ExpertMember = {id:string;state:'PUBLIC'|'ARCHIVED';revision:string;releaseThrough:string|null;digest:string}
export type ExpertMaster = {kind:'gpir-expert-master';publicationId:string;title:string;route:string;accessClass:'ENTITLED';generation:string;childCount:number;publishedCount:number;childrenDigest:string}
export const expertMasterIdentity:string
export const expertMasterPrimaryKey:string
export const expertMasterSecondaryKey:string
export function masterMembers(children:any[]):ExpertMember[]
export function expertMaster(generation:string,members:ExpertMember[],digest:string):ExpertMaster
export function validExpertMaster(value:unknown):value is ExpertMaster
