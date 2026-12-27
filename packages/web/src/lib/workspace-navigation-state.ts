export const safeAreas = ['welcome','video','music','read','vault'] as const;
export type SafeArea = typeof safeAreas[number];
export type ReadPane = 'books'|'novels'|'manga';
export type Workspace = { area: SafeArea; pane?: ReadPane };
const actions = ['home','video','music','read','vault','up-next','settings','updates'] as const;
const actionIds = new Set<string>(actions);
const selections = {
  'books-filter':['all','reading'], 'books-format':['all','epub','pdf'], 'books-sort':['recent','title'],
  'novel-view':['shelf','downloads'], 'vault-filter':['all','active','queued','done'], 'vault-kind':['all','audio','books'],
  'manga-sort':['title','recent'], 'manga-view':['all','reading'],
  'music-view':['overview','local','songs','albums','playlists','artists','recent','smart'],
  'music-sort':['original','title','artist'],
} as const;
const queryKeys = new Set(['books-query','vault-query','manga-query','music-filter']);
const scrollKeys = new Set(['books','vault','manga','music']);
export type Memory = {
  workspace?: Workspace;
  choices?: Record<string,string>;
  scroll?: Record<string,number>;
  pinned?: string[];
  recent?: string[];
};
export function record(value: unknown): Record<string,unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)?value as Record<string,unknown>:{};
}
export function safeChoice(key: string, value: unknown): string|undefined {
  if(key==='manga-category'){
    const id=typeof value==='number'?value:typeof value==='string'&&/^(0|[1-9]\d{0,9})$/.test(value)?Number(value):NaN;
    return Number.isSafeInteger(id)&&id>=0&&id<=0xffffffff?String(id):undefined;
  }
  if(typeof value!=='string')return;
  if(Object.hasOwn(selections,key))return (selections[key as keyof typeof selections] as readonly string[]).includes(value)?value:undefined;
  // Library text is local. Reject URL/path/credential-shaped input.
  if(queryKeys.has(key)&&value.length<=120&&/^[\p{L}\p{M}\p{N}\s.,'’()-]*$/u.test(value)&&!/[A-Za-z0-9_-]{32,}/.test(value))return value;
}
export function safeWorkspace(value:unknown): Workspace|undefined {
  const {area,pane}=record(value);
  if(!safeAreas.includes(area as SafeArea))return;
  return {area:area as SafeArea,...(area==='read'&&typeof pane==='string'&&['books','novels','manga'].includes(pane)?{pane:pane as ReadPane}:{})};
}
function safeActionList(value:unknown,max:number):string[]{
  return Array.isArray(value)?[...new Set(value.filter((id):id is string=>typeof id==='string'&&actionIds.has(id)))].slice(0,max):[];
}
export function sanitizeMemory(value:unknown):Memory {
  const raw=record(value);
  const choices:Record<string,string>={},scroll:Record<string,number>={};
  for(const [key,val] of Object.entries(record(raw.choices))){
    const choice=safeChoice(key,val);
    if(choice!==undefined)choices[key]=choice;
  }
  for(const [key,val] of Object.entries(record(raw.scroll)))if(scrollKeys.has(key)&&typeof val==='number'&&Number.isFinite(val)&&val>=0&&val<=1e6)scroll[key]=val;
  return { workspace:safeWorkspace(raw.workspace),choices,scroll,pinned:safeActionList(raw.pinned,8),recent:safeActionList(raw.recent,5) };
}
export function canRememberAction(id:string){return actionIds.has(id);}
export function orderedActions<T extends {id:string}>(available:T[],memory:Memory):T[]{
  const byId=new Map(available.map(action=>[action.id,action]));
  const ids=new Set([...(memory.pinned??[]),...(memory.recent??[]),...available.map(action=>action.id)]);
  return [...ids].flatMap(id=>byId.has(id)?[byId.get(id)!]:[]);
}
