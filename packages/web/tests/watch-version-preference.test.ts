import {describe,expect,it} from 'vitest';
import {choosePreferredVersion,preferredFormat,readPreferredVersion,writePreferredVersion} from '../src/lib/hosts/shell/watch-version-preference';
import type {AddonOption,AddonStreamGroup} from '../src/lib/hosts/shell/stremio';

const row=(name:string,supported=true):AddonOption=>({name,supported,reason:supported?'direct-https':'unsupported-transport',language:null});
const group=(sourceId:number,rows:AddonOption[]):AddonStreamGroup=>({sourceId,options:{reviewId:sourceId+10,rows}});
const scope={profileId:1,mediaType:'series',itemId:'tt123456'};
const pref=preferredFormat(2,row('1080p HEVC WEB-DL'))!;
function storage(){
  const map=new Map<string,string>();
  return {getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);},map};
}
describe('Watch preferred formats',()=>{
  it('uses only an exact supported source/format match and preserves the native index',()=>{
    const groups=[group(1,[row('1080p HEVC WEB-DL')]),group(2,[row('720p HEVC WEB-DL'),row('1080p HEVC WEB-DL',false),row('1080p HEVC WEB-DL')])];
    expect(choosePreferredVersion(groups,pref)).toEqual({result:groups[1].options,index:2});
    expect(choosePreferredVersion([group(1,[row('1080p HEVC WEB-DL')])],pref)).toBeUndefined();
    expect(choosePreferredVersion([group(2,[row('1080p HEVC WEB-DL'),row('1080p HEVC WEB-DL')])],pref)).toBeUndefined();
    expect(choosePreferredVersion([group(2,[row('1080p AVC WEB-DL')])],pref)).toBeUndefined();
    expect(preferredFormat(2,row('1080p 720p HEVC'))).toBeNull();
    expect(preferredFormat(2,row('Direct HTTPS'))).toBeNull();
  });
  it('persists only technical fields for the exact profile and title',()=>{
    const store=storage();
    const selected=preferredFormat(2,row('1080p HEVC WEB-DL https://fixture.invalid/private'))!;
    expect(writePreferredVersion(scope,selected,store)).toBe(true);
    expect(readPreferredVersion(scope,store)).toEqual(pref);
    expect(readPreferredVersion({...scope,profileId:2},store)).toBeNull();
    expect(readPreferredVersion({...scope,itemId:'tt654321'},store)).toBeNull();
    expect([...store.map.values()].join('')).not.toContain('https://');
    expect(writePreferredVersion(scope,null,store)).toBe(true);
    expect(readPreferredVersion(scope,store)).toBeNull();
  });
  it('fails closed on corrupt state, unavailable storage and invalid identities',()=>{
    const store=storage();
    store.map.set('tsugi-watch-preferred-version-v1:1','{bad');
    expect(readPreferredVersion(scope,store)).toBeNull();
    expect(writePreferredVersion(scope,pref,store)).toBe(true);
    expect(readPreferredVersion(scope,store)).toEqual(pref);
    expect(writePreferredVersion({...scope,itemId:'https://fixture.invalid/'},pref,store)).toBe(false);
    expect(writePreferredVersion(scope,pref,{...store,setItem:()=>{throw Error('quota');}})).toBe(false);
  });
});
