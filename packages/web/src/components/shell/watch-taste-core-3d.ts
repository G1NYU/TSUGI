import {
  ACESFilmicToneMapping, BoxGeometry, Color, Group, HemisphereLight, IcosahedronGeometry,
  MathUtils, Mesh, MeshStandardMaterial, PerspectiveCamera, PointLight, Scene, SphereGeometry,
  TorusGeometry, WebGLRenderer, type BufferGeometry,
} from 'three';

import { tasteSignalColor, type TasteSignal } from './watch-taste-signal';

const poses = {
  standby: { x: [.42, .94, -.44], y: [.52, -.6, .39], z: 0, scale: .94, light: .45 },
  ready: { x: [.46, 1.07, -.46], y: [.52, -.5, .47], z: .12, scale: 1, light: 1.4 },
  asking: { x: [.58, .77, .92], y: [.29, .29, .29], z: .56, scale: .86, light: 2.3 },
  answer: { x: [.29, .65, -.27], y: [.14, -.56, .42], z: .27, scale: 1.1, light: 2.9 },
} satisfies Record<TasteSignal, {x: number[]; y: number[]; z: number; scale: number; light: number}>;

/** The caller owns visibility. This scene does not run an idle render loop. */
export function createTasteCore(canvas: HTMLCanvasElement, onLost: () => void) {
  const renderer = new WebGLRenderer({canvas, alpha: true, antialias: true, powerPreference: 'low-power'});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.3;
  const scene = new Scene();
  const camera = new PerspectiveCamera(35, 1, .1, 30);
  camera.position.set(0,.13,7.05);
  const assembly = new Group();
  scene.add(assembly, new HemisphereLight(0xffffff, 0x32353a, 2.2));
  for (const [power,x,y,z] of [[48,-3,4,4],[26,3,1,-2],[19,1,-4,2]]) {
    const light=new PointLight(0xffffff,power); light.position.set(x,y,z); scene.add(light);
  }

  const metal = new MeshStandardMaterial({roughness:.31,metalness:.63});
  const edge = new MeshStandardMaterial({roughness:.32,metalness:.3});
  const shell = new MeshStandardMaterial({color:0x26232a,roughness:.39,metalness:.47,flatShading:true});
  const lamp = new MeshStandardMaterial({emissiveIntensity:1.4});
  const tone = new Color();
  function recolor(signal: TasteSignal) {
    tone.set(tasteSignalColor(signal));
    metal.color.copy(tone).multiplyScalar(.48);
    edge.color.copy(tone);
    lamp.color.copy(tone);
    lamp.emissive.copy(tone);
  }
  recolor('standby');
  const geometries = new Set<BufferGeometry>();
  function add(group: Group, geometry: BufferGeometry, material: MeshStandardMaterial, z=0) {
    geometries.add(geometry);
    const mesh = new Mesh(geometry,material);
    mesh.position.z=z; group.add(mesh); return mesh;
  }
  add(assembly,new IcosahedronGeometry(.66,1),shell);
  add(assembly,new TorusGeometry(.36,.065,10,48),metal,.53);
  add(assembly,new TorusGeometry(.27,.015,8,48),edge,.57);
  add(assembly,new SphereGeometry(.24,32,20),lamp,.48);
  const screw = new BoxGeometry(.06,.027,.028);
  const rings = [1.01,1.31,1.64].map((radius,i)=>{
    const group = new Group();
    assembly.add(group);
    add(group,new TorusGeometry(radius,.027,8,96),edge);
    add(group,new TorusGeometry(radius-.073,.01,6,92),metal,-.04);
    const segment = new TorusGeometry(radius,.052,10,20,.46);
    for(let n=0;n<5;n++){
      const angle=n*Math.PI*2/5+i*.38;
      add(group,segment,metal).rotation.z=angle;
      const marker=add(group,screw,n===i ? lamp : edge,.035);
      marker.position.x=radius*Math.cos(angle+.48);
      marker.position.y=radius*Math.sin(angle+.48);
      marker.rotation.z=angle+.48;
    }
    return group;
  });

  let visible=false, live=true, frame=0, started=0, tick=0;
  let state:TasteSignal='standby';
  let previous=poses.standby;
  let previousTurns=rings.map((_,i)=>i*.72+previous.z);
  let target=previous;
  function paint(now: number, mix: number) {
    const turn = state==='asking' ? Math.min((now-started)/1000,3)*.65 : 0;
    for(const [i,group] of rings.entries()) {
      group.rotation.set(
        MathUtils.lerp(previous.x[i],target.x[i],mix),
        MathUtils.lerp(previous.y[i],target.y[i],mix),
        MathUtils.lerp(previousTurns[i], i*.72+target.z+(i===1?-turn:turn),mix),
      );
      group.scale.setScalar(MathUtils.lerp(previous.scale,target.scale,mix));
    }
    lamp.emissiveIntensity=MathUtils.lerp(previous.light,target.light,mix);
    renderer.render(scene,camera);
  }
  function stop() { if(frame) cancelAnimationFrame(frame); frame=0; }
  function animate(now:number) {
    frame=0;
    if(!live||!visible||document.hidden) return;
    if(now-tick>=30) {
      tick=now;
      paint(now,1-(1-Math.min((now-started)/560,1))**3);
    }
    if(now-started<(state==='asking'?3000:600)) frame=requestAnimationFrame(animate);
    else paint(now,1);
  }
  function measure() {
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!live||!visible||document.hidden||!w||!h) return;
    renderer.setSize(w,h,false);
    camera.aspect=w/h;
    camera.updateProjectionMatrix();
    paint(performance.now(),1);
  }
  const resize=new ResizeObserver(measure);
  resize.observe(canvas);
  const lose=(event:Event)=>{event.preventDefault();stop();onLost();};
  canvas.addEventListener('webglcontextlost',lose);
  return {
    setVisible(value:boolean) {
      visible=value;
      if(!visible) stop(); else measure();
    },
    setState(next:TasteSignal) {
      if(next===state) return;
      previous = {
        x:rings.map(ring=>ring.rotation.x), y:rings.map(ring=>ring.rotation.y),
        scale:rings[0].scale.x, z:rings[0].rotation.z, light:lamp.emissiveIntensity,
      };
      previousTurns=rings.map(ring=>ring.rotation.z);
      state=next;
      recolor(next);
      target=poses[next];
      stop();
      started=performance.now(); tick=0;
      if(visible&&!document.hidden) frame=requestAnimationFrame(animate);
    },
    dispose() {
      if(!live) return;
      live=false;
      stop();
      resize.disconnect();
      canvas.removeEventListener('webglcontextlost',lose);
      for(const geometry of geometries) geometry.dispose();
      for(const material of [metal,edge,shell,lamp]) material.dispose();
      renderer.dispose();
    },
  };
}
