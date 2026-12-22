import {
  BufferGeometry, Color, Float32BufferAttribute, MathUtils, PerspectiveCamera, Points,
  Scene, ShaderMaterial, WebGLRenderer,
} from 'three';
import portrait from './watch-taste-portrait.json';
import { tasteSignalColor, type TasteSignal } from './watch-taste-signal';

const poses = {
  standby: { yaw: -.27, pitch: .045, spread: .075, intensity: .72 },
  ready: { yaw: -.17, pitch: .015, spread: .0, intensity: .94 },
  asking: { yaw: .22, pitch: -.045, spread: .16, intensity: 1.19 },
  answer: { yaw: -.04, pitch: -.035, spread: .015, intensity: 1.06 },
} satisfies Record<TasteSignal, { yaw: number; pitch: number; spread: number; intensity: number }>;

// eslint-disable-next-line lingui/no-unlocalized-strings -- GLSL source, not user-facing text.
const vertexShader = `
  attribute float grain;
  uniform float spread;
  uniform float time;
  uniform float pixelRatio;
  varying float ink;
  varying float front;
  void main() {
    float seed = dot(position, vec3(13.71, 29.43, 73.11));
    vec3 scatter = vec3(sin(seed), cos(seed*1.63), sin(seed*.71));
    vec3 p = position + spread * scatter * (.55 + .45 * sin(time*2.7 + seed));
    vec4 view = modelViewMatrix * vec4(p,1.);
    gl_Position = projectionMatrix * view;
    gl_PointSize = pixelRatio * mix(.94,1.95,grain) * clamp(7.5/-view.z,.76,1.22);
    ink = grain;
    front = smoothstep(-.49,.52,view.z + 7.7);
  }
`;
// eslint-disable-next-line lingui/no-unlocalized-strings -- GLSL source, not user-facing text.
const fragmentShader = `
  uniform vec3 tone;
  uniform vec3 silver;
  uniform float intensity;
  varying float ink;
  varying float front;
  void main() {
    float speck = 1. - smoothstep(.20,.49,length(gl_PointCoord-.5));
    float glow = clamp((.29 + .83*ink) * (.18 + .82*front) * intensity,0.,.94);
    gl_FragColor = vec4(mix(tone,silver, smoothstep(.32,.83,ink)),speck*glow);
    #include <colorspace_fragment>
  }
`;

function portraitGeometry() {
  const packed=Uint8Array.from(atob(portrait.points),ch=>ch.charCodeAt(0));
  const view=new DataView(packed.buffer);
  const position=new Float32Array(packed.length/7*3);
  const grain=new Float32Array(packed.length/7);
  for(let i=0;i<grain.length;i++) {
    for(let axis=0;axis<3;axis++) position[i*3+axis]=view.getInt16(i*7+axis*2,true)/10000;
    grain[i]=packed[i*7+6]/255;
  }
  return new BufferGeometry()
    .setAttribute('position',new Float32BufferAttribute(position,3))
    .setAttribute('grain',new Float32BufferAttribute(grain,1));
}

/** The caller owns visibility. State changes settle to one still frame. */
export function createTasteCore(canvas: HTMLCanvasElement, onLost: () => void) {
  const renderer=new WebGLRenderer({canvas,alpha:true,antialias:false,powerPreference:'low-power'});
  const pixelRatio=Math.min(window.devicePixelRatio || 1,1.5);
  renderer.setPixelRatio(pixelRatio);
  const scene=new Scene();
  const camera=new PerspectiveCamera(31,1,.1,30);
  camera.position.set(0,0,7.7);
  const geometry=portraitGeometry();
  const uniforms={
    tone:{value:new Color()},silver:{value:new Color()},spread:{value:0},time:{value:0},
    intensity:{value:1},pixelRatio:{value:pixelRatio},
  };
  const material=new ShaderMaterial({uniforms,vertexShader,fragmentShader,transparent:true,depthWrite:false});
  const figure=new Points(geometry,material);
  scene.add(figure);

  let visible=false,live=true,frame=0,started=0,tick=0;
  let state:TasteSignal='standby',previous=poses.standby,target=previous;
  function color(){
    const light=document.documentElement.dataset.tsugiTone==='light';
    uniforms.tone.value.set(light ? '#325175' : tasteSignalColor(state));
    uniforms.silver.value.set(light ? '#162634' : '#f2f6ff');
  }
  function paint(now:number,mix:number,settled=false) {
    const t=settled ? 1 : Math.min(Math.max(0,now-started)/(state==='asking'?1800:750),1);
    uniforms.time.value=t*2.7;
    uniforms.spread.value=MathUtils.lerp(previous.spread,target.spread,mix)+(state==='asking'?.14*Math.sin(Math.PI*t):0);
    uniforms.intensity.value=MathUtils.lerp(previous.intensity,target.intensity,mix);
    figure.rotation.set(MathUtils.lerp(previous.pitch,target.pitch,mix),MathUtils.lerp(previous.yaw,target.yaw,mix),0);
    renderer.render(scene,camera);
  }
  function stop(){if(frame) cancelAnimationFrame(frame);frame=0;}
  function animate(now:number){
    frame=0;
    if(!live||!visible||document.hidden)return;
    const duration=state==='asking'?1800:750;
    if(now-started>=duration){paint(now,1,true);return;}
    if(now-tick>=30){
      tick=now;
      paint(now,1-(1-Math.min((now-started)/600,1))**3);
    }
    frame=requestAnimationFrame(animate);
  }
  function measure(){
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!live||!visible||document.hidden||!w||!h)return;
    renderer.setSize(w,h,false);
    camera.aspect=w/h;
    camera.updateProjectionMatrix();
    color();
    if(!frame)paint(performance.now(),1,true);
  }
  const resize=new ResizeObserver(measure);
  resize.observe(canvas);
  const theme=new MutationObserver(measure);
  theme.observe(document.documentElement,{attributes:true,attributeFilter:['data-tsugi-tone']});
  const lose=(event:Event)=>{event.preventDefault();stop();onLost();};
  canvas.addEventListener('webglcontextlost',lose);
  return {
    setVisible(value:boolean){
      visible=value;
      if(!visible)stop();else measure();
    },
    setState(next:TasteSignal){
      if(next===state)return;
      previous={yaw:figure.rotation.y,pitch:figure.rotation.x,spread:uniforms.spread.value,intensity:uniforms.intensity.value};
      state=next;
      target=poses[next];
      color();
      stop();
      started=performance.now();tick=0;
      if(visible&&!document.hidden)frame=requestAnimationFrame(animate);
    },
    dispose(){
      if(!live)return;
      live=false;
      stop();
      resize.disconnect();
      theme.disconnect();
      canvas.removeEventListener('webglcontextlost',lose);
      geometry.dispose();
      material.dispose();
      renderer.dispose();
    },
  };
}
