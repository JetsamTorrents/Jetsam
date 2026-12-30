/* SPDX-License-Identifier: GPL-3.0-or-later */
function createOmdbProvider({ config, fetchJson, cleanAgeRating }) {
  async function omdbAgeRating(imdbId) {
    const key = config.integrations.omdbApiKey;
    if (!key || !imdbId) return null;
    try {
      const response = await fetchJson(
        `https://www.omdbapi.com/?i=${encodeURIComponent(imdbId)}&apikey=${encodeURIComponent(key)}`,
        { timeout: 6000 },
      );
      return cleanAgeRating(response && response.Rated);
    } catch (_) {
      return null;
    }
  }
  return { omdbAgeRating };
}

export { createOmdbProvider };
