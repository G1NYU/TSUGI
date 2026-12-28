export type StickArrow='ArrowUp'|'ArrowDown'|'ArrowLeft'|'ArrowRight';
/** Hysteresis keeps near-diagonal analogue pushes from sending two arrows. */
export function stickArrow(x:number,y:number,held?:StickArrow):StickArrow|undefined{
  if(!Number.isFinite(x)||!Number.isFinite(y)||Math.hypot(x,y)<(held?0.35:0.55))return undefined;
  const bias=held?1.5:1;
  const across=held==='ArrowUp'||held==='ArrowDown'?Math.abs(x)>Math.abs(y)*bias:Math.abs(x)*bias>=Math.abs(y);
  return across?x<0?'ArrowLeft':'ArrowRight':y<0?'ArrowUp':'ArrowDown';
}
