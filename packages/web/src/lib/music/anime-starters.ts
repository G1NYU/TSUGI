/* eslint-disable lingui/no-unlocalized-strings -- credited proper names and publisher URLs */
import type { ThemeKind } from './anime-themes';

type StarterTheme = {
  title: string;
  artist: string;
  series: string;
  kind: ThemeKind;
  credit: string;
};

/** Editorial starter picks. Links credit publishers and official series
 * sites, not a mirrored chart or a second AnimeThemes API. No media or
 * inferred catalogue IDs are included. */
export const animeStarterThemes: readonly StarterTheme[] = [
  { title: 'Tank!', artist: 'SEATBELTS', series: 'Cowboy Bebop', kind: 'OP', credit: 'https://www.jvcmusic.co.jp/flyingdog/BEBOP/' },
  { title: 'The Real Folk Blues', artist: 'Mai Yamane', series: 'Cowboy Bebop', kind: 'ED', credit: 'https://www.milanrecords.com/release/seatbelts-cowboy-bebop-the-real-folk-blues-legends-2x-lp/' },
  { title: 'battlecry', artist: 'Nujabes feat. Shing02', series: 'Samurai Champloo', kind: 'OP', credit: 'https://record-day.jp/item/sbfd001/' },
  { title: 'Shiki no Uta', artist: 'MINMI', series: 'Samurai Champloo', kind: 'ED', credit: 'https://record-day.jp/item/sbfd001/' },
  { title: 'Peace Sign', artist: 'Kenshi Yonezu', series: 'My Hero Academia Season 2', kind: 'OP', credit: 'https://heroaca.com/music/music_2nd_1/' },
  { title: 'Dakara, Hitori Janai', artist: 'Little Glee Monster', series: 'My Hero Academia Season 2', kind: 'ED', credit: 'https://heroaca.com/music/music_2nd_1/' },
];
