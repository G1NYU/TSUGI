import React from 'react';
import type { IconType } from 'react-icons';
import { LuExternalLink } from 'react-icons/lu';
import {
  SiAnilist,
  SiImdb,
  SiKitsu,
  SiMyanimelist,
  SiThemoviedatabase,
  SiTrakt,
} from 'react-icons/si';
import { IconButton } from '@aiostreams/ui/button';
import { Tooltip } from '@aiostreams/ui/tooltip';
import { currentHost } from '@/lib/hosts';
import { AnidbIcon, TvdbIcon } from '@/components/brand-icons';
import { Anchor } from '@/components/anchor';

const ICONS: Record<string, IconType> = {
  imdb: SiImdb,
  tmdb: SiThemoviedatabase,
  trakt: SiTrakt,
  anilist: SiAnilist,
  myanimelist: SiMyanimelist,
  kitsu: SiKitsu,
  thetvdb: TvdbIcon,
  anidb: AnidbIcon,
};

type Links={ Name?:string|null;Url?:string|null }[]|null|undefined;
export function shownLinks(links:Links){
  if(currentHost().tv)return [];
  return (links??[]).filter((link):link is {Name:string;Url:string}=>!!link.Name&&!!link.Url);
}
export const ExternalLinks = React.memo(function ExternalLinks({
  links,
  menu = false,
}: {
  links: Links;
  menu?: boolean;
}) {
  const usable=shownLinks(links);
  if(!usable.length)return null;
  return (
    <div
      data-ui="external-links"
      className={menu ? "flex flex-col" : "flex flex-wrap items-center gap-0.5"}
    >
      {usable.map((link) => {
        const Icon = ICONS[link.Name.toLowerCase()] ?? LuExternalLink;
        if (menu) return (
          <Anchor key={link.Url} data-ui="external-link" data-name={link.Name.toLowerCase()} href={link.Url} target="_blank" rel="noreferrer" className="tsugi-item-menu-row">
            <Icon aria-hidden />
            <span>{link.Name}</span>
            <LuExternalLink aria-hidden className="tsugi-item-menu-external" />
          </Anchor>
        );
        return (
          <Tooltip
            key={link.Url}
            trigger={
              <Anchor
                data-ui="external-link"
                data-name={link.Name.toLowerCase()}
                href={link.Url}
                target="_blank"
                rel="noreferrer"
                aria-label={link.Name}
              >
                <IconButton
                  size="sm"
                  intent="gray-link"
                  className="px-1.5"
                  icon={<Icon className="text-xl" />}
                  tabIndex={-1}
                />
              </Anchor>
            }
          >
            {link.Name}
          </Tooltip>
        );
      })}
    </div>
  );
});
