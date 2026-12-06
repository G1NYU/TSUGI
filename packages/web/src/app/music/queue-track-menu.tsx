import { discordShareActions } from '@/components/media/discord-share';
import type { DiscordShareMedia } from '@/lib/discord-share-model';
import { BrushList } from '@/components/tsugi-icons';
import { t } from '@lingui/core/macro';
import type { QueueMode } from '@/lib/music/queue';
import type React from 'react';
import type { EclipseTrack, EclipseCatalogItem } from '@/lib/music/eclipse';
import { CardContextMenu, CardActionDropdown, type CardContextAction } from '@/components/media/card-context-menu';

/** Only verified catalogue links are offered; playback source ownership is unchanged. */
export function catalogueNavigationActions(track: EclipseTrack, open: (item: EclipseCatalogItem) => void): CardContextAction[] {
  return [...(track.artistLinks ?? []), ...(track.albumLink ? [track.albumLink] : [])].flatMap(link => {
    if (link.provider !== 'youtube-music' || !link.title.trim() ||
        !(link.kind === 'artist' ? /^UC[\w-]{1,175}$/.test(link.id) : /^MPRE[\w-]{1,175}$/.test(link.id))) return [];
    const title = link.title;
    return [{id:'open-'+link.kind+':'+link.id,
      label:link.kind === 'artist' ? t`Go to artist: ${title}` : t`Go to album: ${title}`,
      run:()=>open({id:link.id,type:link.kind,title:link.title})}];
  });
}
export function QueueTrackMenu({onQueue,disabled=false,className='',share,navigation=[]}:{onQueue:(mode:QueueMode)=>void;disabled?:boolean;className?:string;share?:DiscordShareMedia;navigation?:CardContextAction[]}){
  return <CardActionDropdown title={t`Queue actions`} ui="music-queue-menu" align="end" disabled={disabled} trigger={<button type="button" className={'tsugi-icon-action shrink-0 '+className} disabled={disabled} title={t`Queue actions`} aria-label={t`Queue actions`}><BrushList aria-hidden/></button>} actions={[
    {id:'next',label:t`Play next`,icon:'next',run:()=>onQueue('next')},
    {id:'queue',label:t`Add to queue`,icon:'list',run:()=>onQueue('append')},
    ...navigation,
    ...(share?discordShareActions(share):[]),
  ]}/>;
}

/** Same source-owned actions as the visible dropdown; native row remains the trigger. */
export function QueueTrackContext({title,onQueue,disabled=false,children,share,navigation=[]}:{
  title:string;onQueue?:(mode:QueueMode)=>void;disabled?:boolean;children:React.ReactElement;share?:DiscordShareMedia;navigation?:CardContextAction[];
}){
  if(!onQueue||disabled)return children;
  return <CardContextMenu title={title} actions={[
    {id:'next',label:t`Play next`,run:()=>onQueue('next')},
    {id:'queue',label:t`Add to queue`,run:()=>onQueue('append')},
    ...navigation,
    ...(share?discordShareActions(share):[]),
  ]}>{children}</CardContextMenu>;
}
