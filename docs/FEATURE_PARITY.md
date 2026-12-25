# Client support

Jetsam has a web app and two native TV clients. They use the same Jetsam API, but their feature sets are not identical.

| Client | Platform and stack | Implemented client features |
| --- | --- | --- |
| [Web](https://github.com/JetsamTorrents/Jetsam) | Browser · Vue | Catalogue, search, item details, playback, subtitles, watch history, favorites, watchlist, accounts, friends, watch parties, Kids Mode, and administration |
| [Android TV](https://github.com/JetsamTorrents/Jetsam-Android-TV) | Android TV / Google TV · Kotlin, Compose for TV, Media3 | Catalogue, Movies, TV, Anime, search, item details, source selection, HLS playback, sign-in and two-factor verification, Kids Mode preference, and stream lifecycle |
| [Roku](https://github.com/JetsamTorrents/Jetsam-Roku) | Roku · SceneGraph, BrightScript | Catalogue, Movies, TV, Anime, search, item details, source selection, HLS playback, sign-in and two-factor challenge, Kids Mode preference, and stream lifecycle |

## TV client notes

- Both TV clients default to the official instance at [jetsam.of.to](https://jetsam.of.to).
- Both can be configured to use another Jetsam API instance.
- Android TV distributes development APKs through GitHub Releases.
- Roku distributes a developer-mode sideload ZIP; it is not a Roku-signed store package.

## Feature tracking

Do not treat a feature missing from one client's README as a project-wide limitation. Track support per client and verify the implementation before marking a capability unavailable.
