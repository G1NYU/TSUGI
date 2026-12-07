/* eslint-disable lingui/no-unlocalized-strings -- internal section identifiers and storage keys. */
export type HomeSection='resume'|'next'|'movie'|'series';
export type WatchHomeLayout={order:HomeSection[];hidden:HomeSection[];hero:boolean;controlsVisible:boolean};
const sections:readonly HomeSection[]=['resume','next','movie','series'];
const isSection=(value:unknown):value is HomeSection=>sections.includes(value as HomeSection);
export function normalizeWatchHomeLayout(value:unknown):WatchHomeLayout{
  const row=value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
  const order=Array.isArray(row.order)?[...new Set(row.order.filter(isSection))]:[];
  const hidden=Array.isArray(row.hidden)?[...new Set(row.hidden.filter(isSection))]:[];
  const restored=[...order,...sections.filter(section=>!order.includes(section))];
  // Migrate old layouts without changing the order of existing sections.
  // Insert the new optional shelf immediately after Continue watching.
  if(!order.includes('next')){
    restored.splice(restored.indexOf('next'),1);
    restored.splice(restored.indexOf('resume')+1,0,'next');
  }
  return {order:restored,hidden,hero:row.hero!==false,controlsVisible:row.controlsVisible!==false};
}
export function moveWatchHomeSection(layout:WatchHomeLayout,section:HomeSection,delta:-1|1):WatchHomeLayout{
  const order=[...layout.order],index=order.indexOf(section),target=index+delta;
  if(index<0||target<0||target>=order.length)return layout;
  [order[index],order[target]]=[order[target],order[index]];
  return {...layout,order};
}
export function toggleWatchHomeSection(layout:WatchHomeLayout,section:HomeSection):WatchHomeLayout{
  return {...layout,hidden:layout.hidden.includes(section)?layout.hidden.filter(value=>value!==section):[...layout.hidden,section]};
}
function key(profileId:number){
  if(!Number.isSafeInteger(profileId)||profileId<1)throw new Error('invalid profile');
  return 'tsugi-watch-home-layout-v1:'+profileId;
}
export function readWatchHomeLayout(profileId:number):WatchHomeLayout{
  try{return normalizeWatchHomeLayout(JSON.parse(localStorage.getItem(key(profileId))??'null'));}catch{return normalizeWatchHomeLayout(null);}
}
export function writeWatchHomeLayout(profileId:number,value:WatchHomeLayout|null){
  const name=key(profileId);
  const serialized=value===null?null:JSON.stringify(normalizeWatchHomeLayout(value));
  if(serialized===null)localStorage.removeItem(name);
  else localStorage.setItem(name,serialized);
  if(localStorage.getItem(name)!==serialized)throw new Error('home layout not saved');
}
