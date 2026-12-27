import assert from 'node:assert/strict';

/** Shared visual contract for actual rendered action menus, not CSS string matching. */
export async function assertContextMenuDesign(menu,{motion=false,compact=false}={}){
  await menu.waitFor();
  if(motion)assert.equal(await menu.evaluate(node=>getComputedStyle(node).animationName),'tsugi-action-menu-in');
  else assert.equal(await menu.evaluate(node=>getComputedStyle(node).animationName),'none',
    'reduced-motion menus do not animate');
  await menu.evaluate(node=>Promise.all(node.getAnimations().map(anim=>anim.finished.catch(()=>{}))));
  const visual=await menu.evaluate(node=>{
    const css=getComputedStyle(node), box=node.getBoundingClientRect();
    const item=node.querySelector('[role="menuitem"]');
    const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
    const ctx=canvas.getContext('2d');ctx.fillStyle=css.backgroundColor;ctx.fillRect(0,0,1,1);
    const alpha=ctx.getImageData(0,0,1,1).data[3]/255;
    const kai=document.documentElement.dataset.edition==='kai'&&document.documentElement.dataset.host==='desktop';
    const reduced=matchMedia('(prefers-reduced-transparency:reduce)').matches;
    const forced=matchMedia('(forced-colors:active)').matches;
    return {kai,reduced,forced,alpha,filter:css.backdropFilter,shape:css.borderTopLeftRadius,rim:css.borderTopWidth,gutter:css.paddingInlineStart,
      itemHeight:item.getBoundingClientRect().height,scroll:node.scrollWidth-node.clientWidth,
      idlePaint:[...new Set([...node.querySelectorAll('[role="menuitem"]:not(:hover,:focus,[data-highlighted])')].map(entry=>getComputedStyle(entry).backgroundColor))],
      box:{left:box.left,right:box.right,top:box.top,bottom:box.bottom},viewport:[innerWidth,innerHeight],side:node.dataset.side,inside:box.left>=0&&box.right<=innerWidth+1&&box.top>=0&&box.bottom<=innerHeight+1};
  });
  assert.ok(visual.shape==='12px'&&visual.rim==='1px'&&visual.gutter==='6px'&&visual.inside&&
    visual.scroll<=1&&visual.idlePaint.length<=1&&visual.itemHeight>=(compact?44:36),'shared action menu geometry: '+JSON.stringify(visual));
  if(visual.kai&&!visual.forced){
    const expected=visual.reduced ? .72 : .56;
    assert.ok(Math.abs(visual.alpha-expected)<.025,'shared translucent action menu: '+JSON.stringify(visual));
    assert.equal(visual.filter,visual.reduced?'none':'blur(24px) saturate(1.35)');
  }
}
