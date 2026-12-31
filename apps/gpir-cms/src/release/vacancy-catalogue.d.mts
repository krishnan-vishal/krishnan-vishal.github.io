export const vacancyPrimaryKey: string;
export const vacancySecondaryKey: string;
export function validVacancyGeneration(value: unknown): value is string;
export function validVacancyEditionId(value: unknown): value is string;
export function validVacancyDigest(value: unknown): value is string;
export function validVacancyCatalogue(value: unknown,options?:{allowLegacyDates?:boolean}): boolean;


export type VacancyItem={key:string;publication:any;digest:string}
export function vacancyPublicationRows(p:unknown,namespace:'primary'|'secondary'):VacancyItem[];
export function vacancyItemPlan(p:unknown,namespace:'primary'|'secondary',rows:Array<{source_record_key:string;source_payload:unknown;source_hash:string|null}>):{target:VacancyItem[];changes:VacancyItem[];retire:string[];complete:boolean;legacyRows:Array<{key:string;digest:string}>};
