# Cornera Studio

Analysis of motorcycle and car telemetry recordings for desktop, tablet, phone, and the web.

[Web app](https://studio.cornera.net) · [Releases](https://github.com/cornera-org/studio/releases) · [Formulas](docs/maths.md) · [Catalogs](docs/catalogs.md)

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/img/overview-light.png">
  <img alt="Cornera Studio overview showing track map, traces, sector times, and lap list" src="docs/img/overview-dark.png">
</picture>

## Features

- **Laps & corners:** Compare laps along the track line with delta traces, sector splits, corner-by-corner time to find, and cross-session references.
- **Track maps & imagery:** Color tracks by delta or any channel over cached aerial imagery (FR, ES, CH, NL, US included; Esri key optional).
- **Open formats:** Native Cornera recordings (`.mses`, `.mevt`), AiM (`.xrk`, `.xrz`), Alfano (`.zip`, CSV), CSV, GPX, VBO, and Assetto Corsa replays.
- **Device & cloud sync:** Pair loggers over the local network, enable automatic upload (port `8445`), or pull shared recordings from Cornera Cloud.
- **Maths & vehicles:** Unit-aware calculated channels, starter formula wizard, vehicle constants, and data-driven channel catalogs.
- **Everywhere:** Linux, Windows, macOS, and offline-capable browser mode in English, French, German, Italian, and Spanish.

## Screenshots

| Corners | Multi-channel compare |
| --- | --- |
| ![Corner-by-corner time to find](docs/img/corners.png) | ![Multi-channel trace comparison](docs/img/compare.png) |

## Install

Download from [Releases](https://github.com/cornera-org/studio/releases):

| Platform | Package |
| --- | --- |
| Windows | `…x64-setup.exe` *(unsigned: More info → Run anyway)* |
| macOS 13.1+ | `…universal.dmg` *(not notarized: allow in Privacy & Security)* |
| Debian / Ubuntu | `…amd64.deb` |
| Fedora | `…x86_64.rpm` |
| Other Linux | `…amd64.AppImage` *(`chmod +x` then run)* |

**Web:** [studio.cornera.net](https://studio.cornera.net) runs locally in the browser with no server or install. Everything except local-network device discovery works offline; export recordings you want to keep.

## Build

Requires Rust, Node.js 24, [just](https://just.systems), and on Linux `libwebkit2gtk-4.1-dev librsvg2-dev`.

```sh
just setup      # install packages and Git hooks (once)
just dev        # run desktop app
just test       # run Rust, WASM, and UI tests
just lint       # fmt, clippy, Biome, and tsc
just build      # build installers for this OS
just page       # build static web app into ui/dist-web
```

| Path | Role |
| --- | --- |
| `crates/studio-engine` | File readers, laps, track alignment, stats, formulas |
| `crates/studio-link` | Device discovery, pairing, sync, cloud, imagery |
| `crates/studio-service` | Library, open sessions, JSON request/reply API |
| `crates/studio-web` | WebAssembly host for the browser build |
| `ui/` | React interface with canvas plots (`ui/web/` for browser) |
| `app/` | Tauri desktop shell |

## Sources & License

- Track outlines and game world locations: [OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL); circuit names: [Wikidata](https://www.wikidata.org) (CC0).
- Format references: [libxrk](https://github.com/m3rlin45/libxrk) (MIT), [OpenSourceRacingAnalytics](https://github.com/henrikingo/OpenSourceRacingAnalytics) (Apache-2.0), [DovesDataViewer](https://github.com/TheAngryRaven/DovesDataViewer) (GPL-3.0).
- Aerial imagery credits are displayed directly on the map.

Licensed under [GPL-3.0-or-later](LICENSE).
