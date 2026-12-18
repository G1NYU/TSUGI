import React from 'react';
import { PlayingArtwork } from './music-artwork';
import './liquid-album-backdrop.css';

// eslint-disable-next-line lingui/no-unlocalized-strings -- GLSL is executable shader source, not display text.
const vertexSource = `#version 300 es
out vec2 uv;
void main(){
  vec2 p=vec2(float((gl_VertexID << 1) & 2),float(gl_VertexID & 2));
  uv=vec2(p.x,1.0-p.y);
  gl_Position=vec4(p*2.0-1.0,0.0,1.0);
}`;

// One original, static lens over the cover projection, with a soft edge and
// channel-dependent displacement. It never samples page or desktop pixels.
// eslint-disable-next-line lingui/no-unlocalized-strings -- GLSL is executable shader source, not display text.
const fragmentSource = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D cover;
uniform vec2 crop;
uniform vec2 center;
out vec4 color;
vec3 sampleCover(vec2 point){
  vec2 r=(point-0.5)*crop+0.5;
  return texture(cover,clamp(r,vec2(0.01),vec2(0.99))).rgb;
}
vec3 frost(vec2 q){
  vec2 d=vec2(.014,.019);
  return sampleCover(q)*.30
    + (sampleCover(q+d)+sampleCover(q-d)+sampleCover(q+vec2(d.x,-d.y))+sampleCover(q+vec2(-d.x,d.y)))*.175;
}
void main(){
  vec2 p=(uv-center)/vec2(.53,.43);
  p.y+=.13*p.x;
  vec2 surface=p+vec2(.075*sin(p.y*5.2+p.x*2.0),.10*sin(p.x*3.4));
  float r=length(surface);
  float mask=1.0-smoothstep(.90,1.05,r);
  float rim=exp(-pow((r-.865)*12.0,2.0));
  vec2 direction=normalize(surface+vec2(.0001));
  float roll=sin(p.x*5.0+p.y*2.0);
  vec2 displacement=-direction*(.027*rim+.013*(1.0-smoothstep(.1,.92,r)))
    +vec2(roll*.012,sin(p.x*3.0)*.014)*mask;
  vec2 fringe=direction*.010*rim;
  vec2 q=uv+displacement;
  vec3 glass=vec3(frost(q+fringe).r,frost(q).g,frost(q-fringe).b);
  float sheen=pow(max(0.0,dot(direction,normalize(vec2(-.64,-.77)))),3.0)*rim;
  float bounce=pow(max(0.0,dot(direction,normalize(vec2(.72,.58)))),5.0)*rim;
  glass=mix(glass,vec3(dot(glass,vec3(.2126,.7152,.0722))),.09);
  glass+=vec3(.21,.23,.27)*sheen+vec3(.11,.07,.045)*bounce;
  color=vec4(glass,mask*(.46+.33*rim));
}`;

function liquidProjectionSize(width:number,height:number) {
  const scale=Math.min(1,832/Math.max(1,width),480/Math.max(1,height));
  return [Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale))] as const;
}

function createProjection(canvas:HTMLCanvasElement) {
  const gl=canvas.getContext('webgl2',{alpha:true,antialias:false,depth:false,stencil:false,
    premultipliedAlpha:false,preserveDrawingBuffer:true,powerPreference:'low-power'});
  if(!gl)return null;
  const program=gl.createProgram(),texture=gl.createTexture();
  const dispose=()=>{gl.deleteTexture(texture);gl.deleteProgram(program);};
  if(!program||!texture){dispose();return null;}
  for(const [type,source] of [[gl.VERTEX_SHADER,vertexSource],[gl.FRAGMENT_SHADER,fragmentSource]] as const) {
    const shader=gl.createShader(type);
    if(!shader){dispose();return null;}
    gl.shaderSource(shader,source);gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){gl.deleteShader(shader);dispose();return null;}
    gl.attachShader(program,shader);gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)){dispose();return null;}
  gl.useProgram(program);
  const crop=gl.getUniformLocation(program,'crop'),center=gl.getUniformLocation(program,'center');
  gl.bindTexture(gl.TEXTURE_2D,texture);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  const textureCanvas=document.createElement('canvas');
  let uploaded:HTMLImageElement|null=null;
  return {
    dispose,
    draw(image:HTMLImageElement,w:number,h:number,layout:string) {
      if(image!==uploaded){
        const scale=Math.min(1,768/Math.max(image.naturalWidth,image.naturalHeight));
        textureCanvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
        textureCanvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
        const context=textureCanvas.getContext('2d');
        if(!context)return false;
        context.drawImage(image,0,0,textureCanvas.width,textureCanvas.height);
        // Upload may reject third-party artwork without CORS. Keep the existing
        // CSS blur in that case, without proxying or loading another image.
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,textureCanvas);
        uploaded=image;
      }
      const [width,height]=liquidProjectionSize(w,h);
      if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
      gl.viewport(0,0,width,height);
      const ratio=(w/h)/(image.naturalWidth/image.naturalHeight);
      gl.uniform2f(crop,Math.min(1,ratio),Math.min(1,1/ratio));
      gl.uniform2f(center,w<720?.52:layout==='junction'?.41:layout==='nocturne'?.65:.54,.44);
      gl.drawArrays(gl.TRIANGLES,0,3);
      return !gl.isContextLost()&&gl.getError()===gl.NO_ERROR;
    },
  };
}

export function LiquidAlbumBackdrop({source,layout,readable}:{source:string;layout:string;readable:boolean}) {
  const wrap=React.useRef<HTMLDivElement>(null);
  const plate=React.useRef<HTMLCanvasElement>(null);
  const [canRead,setCanRead]=React.useState(false);
  React.useEffect(()=>{
    const root=wrap.current,canvas=plate.current;
    if(!root||!canvas)return;
    const reduce=matchMedia('(prefers-reduced-transparency:reduce)');
    const forced=matchMedia('(forced-colors:active)');
    let renderer:ReturnType<typeof createProjection>|undefined;
    let failed:HTMLImageElement|null=null;
    let lastImage:HTMLImageElement|null=null,lastWidth=0,lastHeight=0;
    let lost=false;
    const clear=()=>{delete root.dataset.liquidGlass;lastImage=null;};
    const draw=()=>{
      const allowed=!reduce.matches&&!forced.matches;
      if(!allowed||document.hidden||lost){clear();return;}
      const image=root.querySelector('img');
      if(!image?.complete||!image.naturalWidth||!image.naturalHeight||failed===image)return;
      const w=root.clientWidth,h=root.clientHeight;
      if(!w||!h||lastImage===image&&lastWidth===w&&lastHeight===h)return;
      try{
        if(renderer===undefined)renderer=createProjection(canvas);
        if(!renderer?.draw(image,w,h,layout)){clear();failed=image;return;}
        lastImage=image;lastWidth=w;lastHeight=h;
        root.dataset.liquidGlass='refract';
      }catch{clear();failed=image;}
    };
    const sync=()=>{setCanRead(!reduce.matches&&!forced.matches);draw();};
    const contextLost=(event:Event)=>{event.preventDefault();lost=true;renderer=undefined;clear();};
    const contextRestored=()=>{lost=false;failed=null;draw();};
    const observer=new ResizeObserver(draw);
    observer.observe(root);
    root.addEventListener('load',draw,true);
    root.addEventListener('error',clear,true);
    canvas.addEventListener('webglcontextlost',contextLost);
    canvas.addEventListener('webglcontextrestored',contextRestored);
    reduce.addEventListener('change',sync);forced.addEventListener('change',sync);
    document.addEventListener('visibilitychange',draw);
    sync();
    return ()=>{
      observer.disconnect();
      root.removeEventListener('load',draw,true);root.removeEventListener('error',clear,true);
      canvas.removeEventListener('webglcontextlost',contextLost);
      canvas.removeEventListener('webglcontextrestored',contextRestored);
      reduce.removeEventListener('change',sync);forced.removeEventListener('change',sync);
      document.removeEventListener('visibilitychange',draw);
      renderer?.dispose();clear();
    };
  },[layout,source]);
  return <div ref={wrap} className="tsugi-album-backdrop" data-ui="tsugi-album-backdrop" aria-hidden="true">
    <PlayingArtwork source={source} target={544} projection readable={readable||canRead} className="size-full object-cover"/>
    <canvas ref={plate} className="tsugi-album-liquid-plate" data-ui="album-liquid-plate" aria-hidden="true"/>
  </div>;
}
