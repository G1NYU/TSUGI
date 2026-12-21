import { useEffect, useId, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { createRefractionMap, type RefractionMap } from '@/lib/liquid-glass/refraction-map';
import { PlayingArtwork } from './music-artwork';

// A pointer-following reflection, not a cursor replacement. Only the artwork
// layer is refracted so the playback numbers stay sharp and stationary.
function moveReflection(event:PointerEvent<HTMLDivElement>) {
  if (event.pointerType !== 'mouse') return;
  const panel = event.currentTarget;
  const bounds = panel.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;
  panel.style.setProperty('--tape-glint-x', `${100 * (event.clientX - bounds.left) / bounds.width}%`);
  panel.style.setProperty('--tape-glint-y', `${100 * (event.clientY - bounds.top) / bounds.height}%`);
}

export function TapeMonitorGlass({ artworkURL, children }: { artworkURL?:string; children:ReactNode }) {
  const filterId = 'tsugi-tape-lens-' + useId().replace(/[^a-z0-9_-]/gi, '');
  const [map,setMap] = useState<RefractionMap | null>(null);
  useEffect(() => {
    // One small normalized map for both layouts. It is not regenerated on
    // resize, on pointer moves, or on every playback update.
    setMap(createRefractionMap('rounded',144,96,7,.13,{width:96,height:96}));
  }, []);
  const style = map ? ({'--tape-refraction':`url("#${filterId}")`} as CSSProperties) : undefined;
  return <div className="oto-tape-monitor" data-ui="tape-liquid-monitor" style={style} onPointerMove={moveReflection}>
    {map && <svg className="tsugi-liquid-filter" aria-hidden="true">
      <filter id={filterId} x="0%" y="0%" width="100%" height="100%" primitiveUnits="objectBoundingBox" colorInterpolationFilters="sRGB">
        <feImage href={map.href} x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="edge" />
        <feDisplacementMap in="SourceGraphic" in2="edge" scale={map.scale / 144} xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>}
    {artworkURL && <div className="oto-tape-monitor-art" aria-hidden="true">
      <PlayingArtwork source={artworkURL} target={320} projection className="oto-tape-monitor-image" />
    </div>}
    {children}
  </div>;
}
