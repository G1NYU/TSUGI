import assert from 'node:assert/strict';

/** Read rendered corners independently of the component's geometry helper. */
export async function assertNestedSelectionRail(rail, { painted = true } = {}) {
  const marker = rail.locator(':scope > .tsugi-selection-glide[data-ready]:not([hidden])');
  await marker.waitFor();
  const shape = await rail.evaluate(track => {
    const marker = track.querySelector(':scope > .tsugi-selection-glide');
    const css = getComputedStyle(track);
    const outer = Math.min(track.offsetWidth, track.offsetHeight);
    const radius = parseFloat(css.borderTopLeftRadius) * (css.borderTopLeftRadius.endsWith('%') ? outer / 100 : 1);
    const inner = Math.min(marker.offsetWidth, marker.offsetHeight);
    const inset = Math.min(...['Top','Right','Bottom','Left'].map(edge => parseFloat(css['padding'+edge])+parseFloat(css['border'+edge+'Width'])))+1;
    const painted = css.backgroundColor!=='rgba(0, 0, 0, 0)' || css.backgroundImage!=='none' || css.boxShadow!=='none' || parseFloat(css.borderTopWidth)>0;
    return { label:track.getAttribute('aria-label')||track.dataset.name,
      painted, inner:Math.min(parseFloat(getComputedStyle(marker).borderTopLeftRadius),inner/2),
      expected:radius>=outer/2?inner/2:Math.min(inner/2,Math.max(0,radius-inset)),
      nested:marker.style.getPropertyValue('--tsugi-glide-radius') };
  });
  assert.equal(shape.painted, painted, JSON.stringify(shape));
  if(painted) assert.ok(shape.nested && Math.abs(shape.inner-shape.expected)<=1.5, 'Nested indicator follows the actual track: '+JSON.stringify(shape));
  else assert.equal(shape.nested,'','Flat controls do not acquire a track-specific radius');
  return shape;
}
