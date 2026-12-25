/** Build-time edition. Undefined in the unit-test environment means regular TSUGI. */
export const kaiEdition = typeof __TSUGI_KAI__ !== 'undefined' && __TSUGI_KAI__;
/** UI edition and installed product identity are intentionally independent.
 * The migrated original TSUGI keeps Kai's UI but stays on its own update channel. */
export const mainDistribution = kaiEdition && typeof __TSUGI_MAIN_DISTRIBUTION__ !== 'undefined' && __TSUGI_MAIN_DISTRIBUTION__;
export const kaiDistribution = kaiEdition && !mainDistribution;
export type KaiEditorialPane = 'anime' | 'discover' | 'drama';
