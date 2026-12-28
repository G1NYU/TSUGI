import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PictureSurface, ShownFrame } from '../src/lib/subtitles/surface';

const drawImage = vi.fn(), clearRect = vi.fn(), remove = vi.fn();
const canvas = { width: 0, height: 0, getContext: () => ({drawImage,clearRect}), remove };
const close = vi.fn(), bitmap = {width:200,height:40,close};
vi.mock('@/lib/subtitles/libass', () => ({PRUNE_AFTER_MS:60000}));
vi.mock('@/lib/subtitles/surface', () => ({
  overlayCanvas: () => ({canvas,place:()=>{},box:()=>({width:1000,height:500}),unwatch:()=>{}}),
}));
vi.mock('../src/lib/subtitles/pgs/sets', () => ({
  PgsSets: class {
    add() {}
    drop() {}
    async draw() { return {width:1000,height:500,pictures:[{x:400,y:400,image:bitmap}]}; }
  },
}));
import { pgsLayer } from '../src/lib/subtitles/pgs/layer';

describe('picture subtitle sizing',()=>{
  afterEach(()=>{vi.unstubAllGlobals();vi.clearAllMocks();});
  it('shrinks around the same centre, retains lower-line lift and never enlarges',async()=>{
    vi.stubGlobal('window',{devicePixelRatio:1});
    let notify: (frame:ShownFrame)=>void=()=>{};
    const surface:PictureSurface={box:()=>({x:0,y:0,width:1000,height:500}),insert:()=>{},zIndex:()=>'',frames(fn){notify=fn;return ()=>{};},watch:()=>()=>{}};
    const layer=pgsLayer(surface,{height:10,delayMs:0,scale:.5});
    try{
      layer.addEvents([{startMs:0,endMs:2000,data:new Uint8Array()}]);
      notify({mediaTime:1,width:1000,height:500});
      await vi.waitFor(()=>expect(drawImage).toHaveBeenLastCalledWith(bitmap,450,360,100,20));
      layer.setScale(1.5);
      expect(drawImage).toHaveBeenLastCalledWith(bitmap,400,350,200,40);
      layer.setScale(.75);
      expect(drawImage).toHaveBeenLastCalledWith(bitmap,425,355,150,30);
    }finally{layer.destroy();}
    expect(close).toHaveBeenCalledOnce();
  });
});
