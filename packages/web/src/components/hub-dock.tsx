import React from 'react';
import './hub-dock.css';

type HubDestination = {
  id: 'video' | 'music' | 'read' | 'vault';
  label: string;
  detail: string;
  open: () => void;
};
type DockEntry= {
  id:string;
  label:string;
  detail?:string;
  icon:React.ReactNode;
  open:()=>void;
};

/** One lens, tray, hover/keyboard preview and motion system for Home and
 * the profile chooser. Actions retain visible labels, including on touch. */
export function GlassDock({ entries, still=false, actions=false }:{entries:readonly DockEntry[];still?:boolean;actions?:boolean}) {
  const [preview,setPreview]=React.useState<string>();
  const active=Math.max(0,entries.findIndex(item=>item.id===preview));
  if(!entries.length)return null;
  return <div className="tsugi-hub-dock-slot">
    <div className="tsugi-hub-dock" data-still={still||undefined} data-action-dock={actions||undefined} style={{'--dock-index':active} as React.CSSProperties}>
      <span className="tsugi-hub-dock-lens" aria-hidden="true"/>
      {entries.map(({id,label,detail,icon,open},index)=><button key={id} type="button"
        className={'tsugi-hub-dock-button'+(actions?'':' tsugi-world-card')} data-focus="own" data-world={actions?undefined:id} data-dock-action={actions?id:undefined} data-preview={index===active}
        aria-label={label} aria-description={detail} title={label}
        onPointerEnter={event=>{if(event.pointerType==='mouse')setPreview(id);}}
        onFocus={()=>setPreview(id)} onClick={open}>
        <span className="tsugi-hub-dock-glyph" aria-hidden="true">{icon}</span>
        <span className="tsugi-hub-dock-label" aria-hidden="true">{label}</span>
      </button>)}
    </div>
  </div>;
}

// Filled silhouettes are specific to the Home launcher. The sidebar retains
// its established outline family; the shared GlassDock still accepts any glyph.
/* eslint-disable lingui/no-unlocalized-strings -- SVG paths are geometry, not UI copy. */
const hubGlyphs: Record<HubDestination['id'], string> = {
  video: 'M4.5 5h15A2.5 2.5 0 0 1 22 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 16.5v-9A2.5 2.5 0 0 1 4.5 5ZM9.7 8.5v7l6-3.5Z',
  music: 'M12 3.5A9.5 9.5 0 0 0 2.5 13v4a3 3 0 0 0 3 3H7a1 1 0 0 0 1-1v-5.5A1.5 1.5 0 0 0 6.5 12H5a7 7 0 0 1 14 0h-1.5a1.5 1.5 0 0 0-1.5 1.5V19a1 1 0 0 0 1 1h1.5a3 3 0 0 0 3-3v-4A9.5 9.5 0 0 0 12 3.5Z',
  read: 'M3 5.3C5.7 4 8.7 4.3 11 6v14c-2.3-1.7-5.1-2-7.7-.9A.9.9 0 0 1 2 18.3V6.8a1.6 1.6 0 0 1 1-1.5ZM21 5.3C18.3 4 15.3 4.3 13 6v14c2.3-1.7 5.1-2 7.7-.9a.9.9 0 0 0 1.3-.8V6.8a1.6 1.6 0 0 0-1-1.5Z',
  vault: 'M12 2.8 21.3 8 12 13.2 2.7 8ZM2 9.7l9 5v6.5l-8.5-4.8a1 1 0 0 1-.5-.9ZM22 9.7l-9 5v6.5l8.5-4.8a1 1 0 0 0 .5-.9Z',
};
/* eslint-enable lingui/no-unlocalized-strings */

// The supplied liquid-glass tab design is a navigation preview here, not a
// selected workspace: the real destinations still launch on click or Enter.
export function HubDock({ destinations, still = false }: { destinations: HubDestination[]; still?: boolean }) {
  return <GlassDock still={still} entries={destinations.map(item=>({...item,icon:<svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor" stroke="none" aria-hidden="true"><path fill="currentColor" stroke="none" fillRule="evenodd" d={hubGlyphs[item.id]}/></svg> }))}/>;
}
