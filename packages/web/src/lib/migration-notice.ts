import { t } from '@lingui/core/macro';
import { mainDistribution } from './edition';
import { readTsugiInstalledBuild } from './hosts/shell/tsugi-release';

export function isOfficialMigrationBuild() {
  return mainDistribution && readTsugiInstalledBuild().version === '1.1.0';
}

export function migrationHighlights() {
  return t`AIOStreams is the streaming hub. Music has new Tape Deck, Matte black and Graphite defaults; your saved choices stay. Refract tracking works with linked AIO profiles.`;
}
