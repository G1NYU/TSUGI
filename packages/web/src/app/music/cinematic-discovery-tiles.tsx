import { FiArrowRight } from 'react-icons/fi';
import type { IconType } from 'react-icons';
import '@/components/shell/ocean-desk.css';

export type DiscoveryTile = readonly [title:string, description:string, icon:IconType, action:()=>void];

export function CinematicDiscoveryTiles({items}:{items:readonly DiscoveryTile[]}) {
  return <div className="discovery-grid">
    {items.map(([title,copy,Icon,action])=><button type="button" className="discover-tile tsugi-desk-glass" key={title} onClick={action}>
      <span className="tile-icon"><Icon aria-hidden/></span><span><strong>{title}</strong><small>{copy}</small></span><FiArrowRight className="tile-arrow" aria-hidden/>
    </button>)}
  </div>;
}
