/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const ANILIST_FIELDS = "id idMal title{english romaji native} coverImage{large extraLarge} bannerImage averageScore seasonYear episodes duration genres description format isAdult trailer{id site thumbnail}";

function createAniListProvider({ fetchText, decodeEntities, youtubeTrailerUrl }) {
  async function anilistQuery(query, variables) {
    const text = await fetchText("https://graphql.anilist.co", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
      timeout: 20000,
    });
    const response = JSON.parse(text);
    if (response.errors) throw new Error("AniList " + JSON.stringify(response.errors).slice(0, 200));
    return response.data;
  }

  function anilistItem(media) {
    const title = (media.title && (media.title.english || media.title.romaji || media.title.native)) || "Anime";
    const altTitles = [media.title && media.title.english, media.title && media.title.romaji, media.title && media.title.native]
      .filter(Boolean)
      .filter((value, index, all) => all.indexOf(value) === index);
    return {
      key: `anime:anilist:${media.id}`,
      kind: "anime",
      source: "anilist",
      sourceId: media.id,
      title,
      year: media.seasonYear || null,
      altTitles,
      poster: (media.coverImage && (media.coverImage.extraLarge || media.coverImage.large)) || null,
      backdrop: media.bannerImage || null,
      ageRating: media.isAdult ? "18+" : null,
      idMal: media.idMal || null,
      imdbId: null,
      trailerUrl: media.trailer && String(media.trailer.site || "").toLowerCase() === "youtube"
        ? youtubeTrailerUrl(media.trailer.id)
        : null,
      overview: decodeEntities(media.description || ""),
      rating: media.averageScore ? media.averageScore / 10 : null,
      genres: media.genres || [],
      episodes: media.episodes || null,
      format: media.format || null,
      duration: media.duration || null,
      magnets: [],
    };
  }

  async function anilistTrending(page = 1, perPage = 48) {
    const query = `query($p:Int,$pp:Int){Page(page:$p,perPage:$pp){media(type:ANIME,sort:TRENDING_DESC,isAdult:false){${ANILIST_FIELDS}}}}`;
    const data = await anilistQuery(query, {
      p: Math.max(1, Number(page) || 1),
      pp: Math.min(50, Math.max(1, Number(perPage) || 48)),
    });
    return (((data.Page || {}).media) || []).map(anilistItem);
  }

  async function anilistTrendingPages(pages, perPage = 48) {
    const results = await Promise.allSettled((pages || []).map((page) => anilistTrending(page, perPage)));
    const seen = new Set();
    const out = [];
    for (const result of results) {
      if (result.status !== "fulfilled") continue;
      for (const item of result.value) {
        if (seen.has(item.key)) continue;
        seen.add(item.key);
        out.push(item);
      }
    }
    return out;
  }

  async function anilistSearch(query) {
    const searchQuery = `query($s:String){Page(page:1,perPage:32){media(type:ANIME,search:$s,sort:SEARCH_MATCH,isAdult:false){${ANILIST_FIELDS}}}}`;
    const data = await anilistQuery(searchQuery, { s: query });
    return (((data.Page || {}).media) || []).map(anilistItem);
  }

  return { anilistQuery, anilistItem, anilistTrending, anilistTrendingPages, anilistSearch };
}

module.exports = { createAniListProvider };
