import assert from 'node:assert/strict';
import test from 'node:test';
import { branch,verifyQaEnvironment,identifyCapture,samePixels,compareReplies } from './watch-home-webp-feasibility.mjs';

function riff(type,width=96,height=128){
  const payload=Buffer.alloc(5);payload[0]=0x2f;
  payload.writeUInt32LE((width-1)|((height-1)<<14),1);
  const bytes=Buffer.alloc(12+8+6);
  bytes.write('RIFF',0);bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WEBP',8);
  bytes.write(type,12);bytes.writeUInt32LE(payload.length,16);payload.copy(bytes,20);
  return bytes;
}
test('lossless stream and dimensions are explicit, not inferred from requested quality',()=>{
  assert.deepEqual(identifyCapture(riff('VP8L'),'webp'),{width:96,height:128});
  assert.throws(()=>identifyCapture(riff('VP8 '),'webp'),/not a single simple lossless VP8L picture/);
  assert.throws(()=>identifyCapture(riff('ANIM'),'webp'),/not a single simple lossless VP8L picture/);
  assert.throws(()=>identifyCapture(riff('VP8L',16_384,16_384),'webp'),/unsafe dimensions/);
  assert.throws(()=>identifyCapture(riff('VP8L').subarray(0,-1),'webp'),/RIFF|length/);
  const badVersion=riff('VP8L');badVersion[24]|=0x40;
  assert.throws(()=>identifyCapture(badVersion,'webp'),/bitstream version/);
});
test('expanded WebP canvas, if present, must match a single static lossless chunk',()=>{
  const inner=riff('VP8L');
  const bytes=Buffer.concat([inner.subarray(0,12),Buffer.from('VP8X'),Buffer.from([10,0,0,0,16,0,0,0,95,0,0,127,0,0]),inner.subarray(12)]);
  bytes.writeUInt32LE(bytes.length-8,4);
  assert.deepEqual(identifyCapture(bytes,'webp'),{width:96,height:128});
  bytes[24]=94;
  assert.throws(()=>identifyCapture(bytes,'webp'),/canvas size mismatch/);
  bytes[20]|=2;
  assert.throws(()=>identifyCapture(bytes,'webp'),/not a single simple lossless/);
});
test('single lossless picture may carry one bounded, validated ICC profile',()=>{
  const inner=riff('VP8L');
  const extended=Buffer.from([10,0,0,0,32,0,0,0,95,0,0,127,0,0]);
  const profile=Buffer.alloc(128);profile.writeUInt32BE(128);profile.write('acsp',36);
  const make=(icc, last=inner.subarray(12))=>{
    const bytes=Buffer.concat([inner.subarray(0,12),Buffer.from('VP8X'),extended,...(icc?[Buffer.from('ICCP'),Buffer.from([128,0,0,0]),icc]:[]),last]);
    bytes.writeUInt32LE(bytes.length-8,4);
    return bytes;
  };
  assert.deepEqual(identifyCapture(make(profile),'webp'),{width:96,height:128});
  assert.throws(()=>identifyCapture(make(undefined),'webp'),/incomplete ICC/);
  const bad=Buffer.from(profile);bad[37]=88;
  assert.throws(()=>identifyCapture(make(bad),'webp'),/ICCP/);
  assert.throws(()=>identifyCapture(make(profile,riff('VP8 ').subarray(12)),'webp'),/VP8 .+?\)/);
});
test('reject altered color, alpha loss, partial opaque paint, and wrong client size',()=>{
  const a={width:10,height:10,sha256:'one',alpha:{zero:0,mid:0,solid:100}};
  assert.doesNotThrow(()=>samePixels(a,a,false));
  assert.throws(()=>samePixels(a,{...a,width:11},false),/not pixel-identical/);
  assert.throws(()=>samePixels(a,{...a,sha256:'two'},false),/not pixel-identical/);
  const t={...a,alpha:{zero:10,mid:6,solid:84}};
  assert.doesNotThrow(()=>samePixels(t,t,true));
  assert.throws(()=>samePixels(t,t,false),/entirely opaque/);
  assert.throws(()=>samePixels(a,a,true),/did not preserve/);
});
test('preflight gates 25 ms p50 benefit without p95 tail cost',()=>{
  const make=(key,value)=>({[key]:{replyMs:value}});
  const pairs=Array.from({length:10},(_,i)=>({...make('png',90+i),...make('webp',60+i)}));
  assert.equal(compareReplies(pairs).qualified,true);
  pairs[9].webp.replyMs=100;
  assert.equal(compareReplies(pairs).qualified,false);
});
test('runner excludes local Windows or other environments and branches',()=>{
  const env={GITHUB_ACTIONS:'true',RUNNER_OS:'Windows',GITHUB_EVENT_NAME:'push',GITHUB_REPOSITORY:'G1NYU/TSUGI',
    GITHUB_REF:branch,TSUGI_RESTORE_WEBP_PREFLIGHT:'1',REPLAY_DISPLAY:'wide'};
  assert.doesNotThrow(()=>verifyQaEnvironment(env,'win32'));
  for(const name of Object.keys(env))assert.throws(()=>verifyQaEnvironment({...env,[name]:undefined},'win32'),/isolated Windows QA/);
  assert.throws(()=>verifyQaEnvironment(env,'linux'),/isolated Windows QA/);
});
