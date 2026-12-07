<p align="center">
  <img src="assets/jellio-mark-animated.svg" width="140" alt="Jellio for Samsung Tizen">
</p>

<h1 align="center">Jellio for Samsung Tizen</h1>

<p align="center">
  The Samsung Tizen Smart TV client for Jellio, matched 1:1 to Jellio TV (v1.7.0)<br>
  for 2018 and newer Samsung TVs (Tizen 4.0+).
</p>

## Features (v1.7.0 Parity)

- **Dual-engine hardware playback**: native Samsung `AVPlay` transparent video plane
  pipeline for 4K, HDR10, Dolby Vision, and multi-channel audio passthrough, with
  automatic HTML5 `<video>` fallback, client-side SRT/VTT/ASS subtitle parser & live sync
  offset, accelerated hold-to-seek, `SeekWatch` recovery, Dialogue Boost, and Auto-Skip
  Intro / Credits.
- **Stream warmth, editions & resilience**: proactive background stream warmup with
  `Ready` badges, Theatrical/Director's Cut/Extended/IMAX/B&W Edition selector pills,
  automatic failover across alternate streams, BufferWatch stall switching, and 1-hour
  PausedTooLong auto-exit.
- **End Screen & Discovery**: preloaded TMDB + Similar "More Like This" End Screen with
  5-second dwell preview, Watchlist auto-remove after completion, Studio Hubs, Coming
  Soon releases, customizable rows, and 1-click Library Genre pinning from Search.
- **Live TV & Stream Links**: Fullscreen Live TV player with Up/Down channel zapping,
  Channel Guide drawer, category/favorites filters, OSK Search, and phone-scanned QR
  Stream Link Pairing.
- **Ani-Sync, Display Scale & Quick Hub**: Multi-tracker Ani-Sync (AniList,
  MyAnimeList, Shikimori, Simkl PIN login), Interface Scale (100% / 90% / 80%), live
  Overscan Calibration corner brackets, custom remote key recording, Seasonal canvas
  effects, Dynamic Island Home Now Playing pill, SyncPlay Group Watch, and Friends.
- **7-language localization**: English, German, Spanish, French, Italian, Polish, and
  Portuguese.

## Requirements

- A Samsung Smart TV running **Tizen 4.0 or later** (2018 model year and newer)
- A Jellyfin server running the [Jellio plugin](https://github.com/NoahSKipp/Jellio)
- Node.js 20+ and [Tizen Studio](https://developer.samsung.com/smarttv/develop/tools/tizen-studio.html)
  (or built-in fallback ZIP `.wgt` builder via `npm run package`)

## Sideloading & Packaging

Package the Tizen `.wgt` widget using:

```bash
npm run package
```

Or package and install directly via Tizen Studio CLI:

```bash
sdb connect <TV_IP>
tizen package -t wgt -s <PROFILE_NAME> -- .
tizen install -n Jellio.wgt -t <TV_DEVICE_NAME>
```

## Development & Tests

Jellio for Tizen is written in zero-build ES6 modules with zero runtime dependencies.

Run the full Node.js test suite:

```bash
npm test
```

## Credits

- UI/UX matched to [Jellio TV](https://github.com/NoahSKipp/Jellio-TV) and inspired by
  [NuvioTV](https://github.com/NuvioMedia/NuvioTV)

## License

GNU General Public License v3.0