import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';

export const branch = 'refs/heads/research/watch-home-209-webp-preflight';
const maxEncoded = 32 * 1024 * 1024;
const pngSignature = '89504e470d0a1a0a';
const maxPixels = 20_000_000;
const options = Object.freeze({fromSurface:true,captureBeyondViewport:false,optimizeForSpeed:true});
const unsupported = reason => new Error('CODEC NOT QUALIFIED: '+reason);
export function verifyQaEnvironment(env, platform = process.platform) {
  assert.ok(platform==='win32' && env.GITHUB_ACTIONS==='true' && env.RUNNER_OS==='Windows'
    && env.GITHUB_EVENT_NAME==='push' && env.GITHUB_REPOSITORY==='G1NYU/TSUGI'
    && env.GITHUB_REF===branch && env.TSUGI_RESTORE_WEBP_PREFLIGHT==='1'
    && ['wide','compact'].includes(env.REPLAY_DISPLAY),
    'WebP feasibility may only run on the isolated Windows QA branch and runner.');
}
export function identifyCapture(bytes, format) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 24 || bytes.length > maxEncoded) throw unsupported('encoded length out of range');
  let width, height;
  if (format==='png') {
    if (bytes.subarray(0,8).toString('hex')!==pngSignature || bytes.toString('ascii',12,16)!=='IHDR'
      || bytes.readUInt32BE(8)!==13) throw unsupported('invalid PNG control header');
    width=bytes.readUInt32BE(16);
    height=bytes.readUInt32BE(20);
  } else {
    if (format!=='webp' || bytes.toString('ascii',0,4)!=='RIFF' || bytes.toString('ascii',8,12)!=='WEBP'
      || bytes.readUInt32LE(4)!==bytes.length-8) throw unsupported('runtime did not return WebP RIFF');
    let extended, hasColorProfile=false;
    const seen=[];
    for(let offset=12;offset<bytes.length;){
      if (offset+8>bytes.length) throw unsupported('truncated WebP header');
      const type=bytes.toString('ascii',offset,offset+4);
      const n=bytes.readUInt32LE(offset+4),start=offset+8,end=start+n+(n%2);
      if (end>bytes.length) throw unsupported('truncated WebP chunk');
      const flags=bytes[start];
      seen.push(type+'('+n+')'+(type==='VP8X'?' flags=0x'+(flags??0).toString(16):''));
      if (type==='VP8X' && offset===12 && n===10 && !extended
        && (flags&~0x30)===0 && bytes.readUIntLE(start+1,3)===0) {
        extended={width:1+bytes.readUIntLE(start+4,3),height:1+bytes.readUIntLE(start+7,3),color:!!(flags&0x20)};
      } else if (type==='ICCP' && extended?.color && !hasColorProfile && width===undefined
        && n>=128 && n<=1024*1024 && bytes.readUInt32BE(start)===n && bytes.toString('ascii',start+36,start+40)==='acsp') {
        // CDP can attach an ICC color profile to its still image. Full rendered RGB/alpha
        // equality against PNG below remains required; the profile isn't a pixel proof.
        hasColorProfile=true;
      } else if (type==='VP8L' && n>=5 && width===undefined && bytes[start]===0x2f && end===bytes.length) {
        const bits=bytes.readUInt32LE(start+1);
        if (bits>>>29) throw unsupported('invalid lossless bitstream version');
        width=(bits&0x3fff)+1;
        height=((bits>>>14)&0x3fff)+1;
      } else throw unsupported('not a single simple lossless VP8L picture: '+seen.join(', '));
      offset=end;
    }
    if (!width || (extended && (extended.width!==width || extended.height!==height))) throw unsupported('missing VP8L or canvas size mismatch');
    if (!!extended?.color!==hasColorProfile) throw unsupported('incomplete ICC color profile metadata');
  }
  if (!(width>=1 && height>=1 && width*height<=maxPixels)) throw unsupported('unsafe dimensions');
  return {width,height};
}
export function samePixels(control, candidate, transparent) {
  if (control.width!==candidate.width || control.height!==candidate.height || control.sha256!==candidate.sha256)
    throw unsupported('PNG/WebP are not pixel-identical');
  if (transparent) {
    if (control.alpha.zero===0 || control.alpha.mid===0 || control.alpha.solid===0
      || candidate.alpha.zero===0 || candidate.alpha.mid===0 || candidate.alpha.solid===0)
      throw unsupported('transparent witness did not preserve zero, partial and opaque alpha');
  } else if (control.alpha.zero || control.alpha.mid || candidate.alpha.zero || candidate.alpha.mid) {
    throw unsupported('actual Home frame was not entirely opaque');
  }
}
const quantile=(values,p)=>values.toSorted((a,b)=>a-b)[Math.ceil(values.length*p)-1];
export function compareReplies(pairs) {
  const values=format=>pairs.map(pair=>pair[format].replyMs);
  const png=values('png'),webp=values('webp');
  const p50delta=quantile(png,0.5)-quantile(webp,0.5);
  const p95delta=quantile(png,0.95)-quantile(webp,0.95);
  return {p50delta,p95delta,qualified:p50delta>=25 && p95delta>=0};
}

async function capture(session,format){
  const before=performance.now();
  const reply=await session.send('Page.captureScreenshot', format==='png'
    ? {...options,format} : {...options,format,quality:100});
  const replyMs=performance.now()-before;
  if (typeof reply.data!=='string' || reply.data.length>Math.ceil(maxEncoded/3)*4) throw unsupported('CDP returned invalid image payload');
  const bytes=Buffer.from(reply.data,'base64');
  return {replyMs,size:bytes.length,lens:identifyCapture(bytes,format),data:reply.data};
}
async function pixels(page,record,format,physical,transparent){
  const before=performance.now();
  const proof=await page.evaluate(async ({record,format,physical,transparent})=>{
    const raw=Uint8Array.from(atob(record.data),ch=>ch.charCodeAt(0));
    const bitmap=await createImageBitmap(new Blob([raw],{type:'image/'+format}),{premultiplyAlpha:'none'});
    try{
      const {width,height}=bitmap;
      if(width!==physical.width || height!==physical.height || width!==record.lens.width || height!==record.lens.height)
        throw Error('capture dimensions differ from actual native client size');
      const canvas=new OffscreenCanvas(width,height);
      const ctx=canvas.getContext('2d',{alpha:true,colorSpace:'srgb',willReadFrequently:true});
      ctx.drawImage(bitmap,0,0);
      const rgba=ctx.getImageData(0,0,width,height,{colorSpace:'srgb'}).data;
      const alpha={zero:0,mid:0,solid:0};
      for(let i=3;i<rgba.length;i+=4){const a=rgba[i];alpha[a===0?'zero':a===255?'solid':'mid']++;}
      const bytes=await crypto.subtle.digest('SHA-256',rgba);
      const sha256=[...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,'0')).join('');
      const pixel=(x,y)=>Array.from(rgba.subarray((y*width+x)*4,(y*width+x)*4+4));
      const scale=devicePixelRatio,unit=n=>Math.round(n*scale);
      const witness=transparent ? [pixel(unit(4),unit(4)),pixel(unit(24),unit(24)),pixel(unit(64),unit(24))]
        : [pixel(width-unit(7.5),unit(14)),pixel(width-unit(7.5),height-unit(14)),pixel(unit(8),unit(80))];
      let heroColors=null;
      if(!transparent){
        const art=[...document.querySelectorAll('.tsugi-home-featured img[data-hero-frame="front"]')]
          .find(img=>img.complete&&img.naturalWidth>=500&&img.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}));
        if(!art)throw Error('Missing decoded visible real Movies Home hero artwork');
        const rect=art.getBoundingClientRect();
        const left=Math.max(0,rect.left),top=Math.max(0,rect.top);
        const right=Math.min(innerWidth,rect.right),bottom=Math.min(innerHeight,rect.bottom);
        if(right-left<70||bottom-top<70)throw Error('Movies Home hero does not cover a qualified paint region');
        const shades=new Set();
        for(let y=1;y<8;y++)for(let x=1;x<8;x++){
          const rgba=pixel(unit(left+(right-left)*x/8),unit(top+(bottom-top)*y/8));
          if(rgba[3]===255)shades.add(rgba.slice(0,3).join(','));
        }
        heroColors=shades.size;
        if(heroColors<12)throw Error('A flat/blank capture is not witnessed hero artwork');
      }
      return {width,height,alpha,sha256,witness,heroColors};
    }finally{bitmap.close();}
  },{record:{data:record.data,lens:record.lens},format,physical,transparent});
  const expected=transparent ? [[0,0,0,0],[32,160,224,128],[244,203,64,255]]
    : [[0,232,255,255],[249,85,211,255],[11,13,18,255]];
  assert.ok(proof.witness.every((pixel,i)=>pixel.every((v,c)=>Math.abs(v-expected[i][c])<=2)), 'paint witness missing or wrong: '+JSON.stringify(proof.witness));
  return {...proof,decodeAndProofMs:performance.now()-before};
}

export async function runCodecPreflight({page,session,output,env=process.env}){
  verifyQaEnvironment(env);
  const physical={width:Number(env.TSUGI_WEBP_NATIVE_WIDTH),height:Number(env.TSUGI_WEBP_NATIVE_HEIGHT)};
  assert.ok(Number.isInteger(physical.width)&&Number.isInteger(physical.height)&&physical.width>=500
    &&physical.height>=480&&physical.width*physical.height<=maxPixels
    &&(env.REPLAY_DISPLAY==='wide'?physical.width>=1900:physical.width<=1460),'qualified native client rectangle required');
  const rt=await session.send('Browser.getVersion');
  const result={status:'unqualified',reason:null,display:env.REPLAY_DISPLAY,physical,
    runtime:{product:rt.product,revision:rt.revision,protocol:rt.protocolVersion},pairs:[]};
  const paint=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const one=async(sequence,transparent=false)=>{
    await page.waitForTimeout(250);
    await paint();
    if (!await page.evaluate(()=>document.hasFocus() && !document.hidden
      && !!document.querySelector('[data-watch-pane="home"][data-window-restore-intent="true"]'))) {
      if (!transparent || !await page.evaluate(()=>document.hasFocus()&&!document.hidden))
        throw unsupported('test app is no longer the foreground qualified target');
    }
    const records={};
    for(const format of sequence) records[format]=await capture(session,format);
    const proofs={};
    // Decode and hash only after both CDP reply measurements have stopped.
    for(const format of sequence) proofs[format]=await pixels(page,records[format],format,physical,transparent);
    samePixels(proofs.png,proofs.webp,transparent);
    return {order:sequence, ...Object.fromEntries(sequence.map(format=>[format,{
      encodedBytes:records[format].size,replyMs:records[format].replyMs,...proofs[format]}]))};
  };
  try{
    await page.evaluate(()=>{
      const flag=document.createElement('span');
      flag.setAttribute('aria-hidden','true');
      Object.assign(flag.style,{position:'fixed',left:'4px',top:'76px',width:'8px',height:'8px',
        background:'#0b0d12',zIndex:'2147483647',pointerEvents:'none'});
      document.body.append(flag);
    });
    const first=env.REPLAY_DISPLAY==='wide'?['png','webp']:['webp','png'];
    const second=first.toReversed();
    await one(first);await one(second); // warm both encoder orders, discard timing
    let immutable;
    for(let i=0;i<10;i++){
      const pair=await one(i%2?second:first);
      immutable??=pair.png.sha256;
      if(pair.png.sha256!==immutable)throw unsupported('actual Movies Home pixels changed between pairs');
      result.pairs.push(pair);
    }
    await session.send('Emulation.setDefaultBackgroundColorOverride',{color:{r:0,g:0,b:0,a:0}});
    await page.evaluate(()=>{
      for(const node of [...document.styleSheets])node.disabled=true;
      document.querySelectorAll('style,[style]').forEach(node=>node.removeAttribute('style'));
      document.body.replaceChildren();
      Object.assign(document.body.style,{margin:'0',background:'transparent'});
      const block=(left,background)=>{
        const el=document.createElement('span');
        Object.assign(el.style,{position:'fixed',left,top:'16px',width:'16px',height:'16px',background});
        document.body.append(el);
      };
      block('16px','rgba(32,160,224,0.5)');
      block('56px','rgb(244,203,64)');
    });
    result.transparent=await one(first,true);
    result.comparison=compareReplies(result.pairs);
    result.status=result.comparison.qualified?'qualifies-for-separate-native-test':'not-faster-enough';
  }catch(error){
    result.reason=String(error?.message??error);
  }finally{
    await session.send('Emulation.setDefaultBackgroundColorOverride').catch(()=>{});
    await writeFile(output,JSON.stringify(result,null,2));
    console.log('WEBP_FEASIBILITY '+JSON.stringify({status:result.status,reason:result.reason,
      qualifiedOpaquePairs:result.pairs.length,comparison:result.comparison,runtime:result.runtime}));
  }
  if (result.status==='unqualified') throw Error(result.reason);
  return result;
}
