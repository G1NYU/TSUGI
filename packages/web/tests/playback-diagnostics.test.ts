import { describe,expect,it } from 'vitest';
import { playbackDiagnosticsText,type PlaybackDiagnosticFacts } from '../src/lib/playback/playback-diagnostics';

const facts:PlaybackDiagnosticFacts={category:'before-load',engine:'mpv',source:'server',loaded:false,firstFrame:false,retryAvailable:true,directPlaySupported:true};
describe('privacy-safe playback diagnostics',()=>{
  it('only includes explicitly allowed technical fields',()=>{
    const report=JSON.parse(playbackDiagnosticsText({webVersion:'1.1.0',webBuild:'abcdef1234',bridge:{platform:'windows',version:'0.28.0'},facts}));
    expect(report).toEqual({format:'tsugi-playback-diagnostics',version:1,app:{version:'1.1.0',build:'abcdef1234',platform:'windows'},playback:{
      category:'before-load',engine:'mpv',source:'server',loaded:false,firstFrame:false,waiting:null,retryAvailable:true,converting:null,directPlaySupported:true,conversionSupported:null,
    }});
  });
  it('does not copy arbitrary fields or tainted enum/flag/build values',()=>{
    const secret='https://private.example/stream?token=SECRET-TOKEN';
    const raw=playbackDiagnosticsText({webVersion:secret,webBuild:secret,bridge:{platform:secret,version:secret,credentials:secret},facts:{
      ...facts,category:secret,engine:secret,source:secret,loaded:secret,error:secret,headers:secret,url:secret,title:secret,account:secret,
    } as unknown as PlaybackDiagnosticFacts});
    expect(raw).not.toContain('SECRET-TOKEN');expect(raw).not.toContain('https://');expect(raw).not.toContain('headers');
    expect(JSON.parse(raw).playback).toMatchObject({category:null,engine:null,source:null,loaded:null});
  });
});
