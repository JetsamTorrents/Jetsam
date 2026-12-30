/* SPDX-License-Identifier: GPL-3.0-or-later */

/**
 * Provider Loader
 * Lazy-loads providers on first use for faster startup
 */

const providerCache = new Map();

/**
 * Create a lazy provider loader
 * Providers are only loaded when first accessed
 */
export function createProviderLoader(config, fetchJson, fetchText, magnetFromHash, hashFromMagnet, decodeEntities) {
  const providers = {
    // Torrent providers
    yts: () => import('./yts.js').then(m => m.createYtsProvider({ config, fetchJson, magnetFromHash })),
    internetArchive: () => import('./internetArchive.js').then(m => m.createInternetArchiveProvider({ fetchJson, magnetFromHash, decodeEntities })),
    nyaa: () => import('./nyaa.js').then(m => m.createNyaaProvider({ fetchText, decodeEntities, magnetFromHash, hashFromMagnet })),
    eztv: () => import('./eztv.js').then(m => m.createEztvProvider({ fetchJson, magnetFromHash, hashFromMagnet })),
    limeTorrents: () => import('./limeTorrents.js').then(m => m.createLimeTorrentsProvider({ fetchText, decodeEntities, magnetFromHash, slugify: (s) => s })),
    torrentFunk: () => import('./torrentFunk.js').then(m => m.createTorrentFunkProvider({ fetchJson, magnetFromHash, hashFromMagnet })),
    solidTorrents: () => import('./solidTorrents.js').then(m => m.createSolidTorrentsProvider({ fetchJson, magnetFromHash, hashFromMagnet })),
    animeTosho: () => import('./animeTosho.js').then(m => m.createAnimeToshoProvider({ fetchJson, magnetFromHash, hashFromMagnet })),
    glodls: () => import('./glodls.js').then(m => m.createGlodlsProvider({ fetchJson, magnetFromHash, hashFromMagnet })),
    pirateBay: () => import('./pirateBay.js').then(m => m.createPirateBayProvider({ fetchJson, fetchText, magnetFromHash, hashFromMagnet })),
    rarbg: () => import('./rarbg.js').then(m => m.createRarbgProvider({ fetchJson, magnetFromHash, hashFromMagnet })),
    '1337x': () => import('./1337x.js').then(m => m.create1337xProvider({ fetchJson, fetchText, magnetFromHash, hashFromMagnet })),
    torrentGalaxy: () => import('./torrentGalaxy.js').then(m => m.createTorrentGalaxyProvider({ fetchJson, magnetFromHash, hashFromMagnet })),
    kickassTorrents: () => import('./kickassTorrents.js').then(m => m.createKickassTorrentsProvider({ fetchJson, magnetFromHash, hashFromMagnet })),
    torrentquest: () => import('./torrentquest.js').then(m => m.createTorrentquestProvider({ fetchJson, magnetFromHash, hashFromMagnet })),
    ext: () => import('./ext.js').then(m => m.createExtProvider({ fetchJson, fetchText, magnetFromHash, hashFromMagnet })),
    bitsearch: () => import('./bitsearch.js').then(m => m.createBitsearchProvider({ fetchJson, fetchText, magnetFromHash, hashFromMagnet })),
    
    // Streaming providers
    vidsrc: () => import('./vidsrc.js').then(m => m.createVidsrcProvider({ config, fetchJson })),
    twoEmbed: () => import('./twoEmbed.js').then(m => m.createTwoEmbedProvider({ fetchJson })),
    vidlink: () => import('./vidlink.js').then(m => m.createVidlinkProvider({ fetchJson })),
    vidcore: () => import('./vidcore.js').then(m => m.createVidcoreProvider({ fetchJson })),
    vidfast: () => import('./vidfast.js').then(m => m.createVidfastProvider({ fetchJson })),
    filemoon: () => import('./filemoon.js').then(m => m.createFilemoonProvider({ fetchJson, fetchText })),
    streamtape: () => import('./streamtape.js').then(m => m.createStreamtapeProvider({ fetchJson, fetchText })),
    uqload: () => import('./uqload.js').then(m => m.createUqloadProvider({ fetchJson, fetchText })),
    doodstream: () => import('./doodstream.js').then(m => m.createDoodstreamProvider({ fetchJson, fetchText })),
    streamwish: () => import('./streamwish.js').then(m => m.createStreamwishProvider({ fetchJson, fetchText })),
    multistream: () => import('./multistream.js').then(m => m.createMultistreamProvider({ fetchJson, fetchText })),
    embedwave: () => import('./embedwave.js').then(m => m.createEmbedwaveProvider({ fetchJson, fetchText })),
    
    // Metadata providers
    trakt: () => import('./trakt.js').then(m => m.createTraktProvider({ config, fetchJson })),
    tvdb: () => import('./tvdb.js').then(m => m.createTvdbProvider({ config, fetchJson })),
    watchmode: () => import('./watchmode.js').then(m => m.createWatchmodeProvider({ config, fetchJson })),
    anilist: () => import('./anilist.js').then(m => m.createAniListProvider({ fetchText, decodeEntities })),
    cinemeta: () => import('./cinemeta.js').then(m => m.createCinemetaProvider({ fetchJson })),
    fanart: () => import('./fanart.js').then(m => m.createFanartProvider({ fetchJson })),
    jikan: () => import('./jikan.js').then(m => m.createJikanProvider({ fetchJson })),
    kitsu: () => import('./kitsu.js').then(m => m.createKitsuProvider({ fetchJson })),
    omdb: () => import('./omdb.js').then(m => m.createOmdbProvider({ config, fetchJson })),
    tmdb: () => import('./tmdb.js').then(m => m.createTmdbProvider({ config, fetchJson })),
    tvmaze: () => import('./tvmaze.js').then(m => m.createTvmazeProvider({ fetchJson })),
  };

  /**
   * Get a provider instance (lazy-loaded)
   */
  async function getProvider(name) {
    if (!providers[name]) {
      throw new Error(`Provider '${name}' not found`);
    }
    
    if (providerCache.has(name)) {
      return providerCache.get(name);
    }
    
    const provider = await providers[name]();
    providerCache.set(name, provider);
    return provider;
  }

  /**
   * Get multiple provider instances
   */
  async function getProviders(names) {
    const results = [];
    for (const name of names) {
      try {
        const provider = await getProvider(name);
        results.push(provider);
      } catch (error) {
        console.error(`Failed to load provider '${name}':`, error.message);
      }
    }
    return results;
  }

  /**
   * Clear provider cache (useful for testing)
   */
  function clearCache() {
    providerCache.clear();
  }

  /**
   * Get list of all available providers
   */
  function getAllProviderNames() {
    return Object.keys(providers);
  }

  return {
    getProvider,
    getProviders,
    clearCache,
    getAllProviderNames,
  };
}

export default createProviderLoader;
