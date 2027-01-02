# Development

## Parts

| | |
|---|---|
| `crates/studio-engine` | Reads files, cuts laps, lines them up along the track, statistics, formulas. No network, no screen |
| `crates/studio-link` | Everything on a network: finds loggers, pairs, copies or receives recordings, cloud, aerial images |
| `crates/studio-service` | The library, open sessions, documents. Takes requests as JSON, gives replies |
| `ui/` | The interface: React, with plots on canvas |
| `app/` | The desktop window (Tauri) between the two |
| `crates/studio-web`, `ui/web/` | The web page between the two: the same service as WebAssembly, and the small system it runs on |

A click goes `ui/src/service/client.ts` → window or web worker → `Service::call` in `studio-service` → engine or link.
The types of requests and replies are Rust. `just types` writes them to `ui/src/service/types.ts`.

## The web page

The code is built for `wasm32-wasip1`. `ui/web/system.ts` plays the operating system, so files, clocks and randomness
work as everywhere. Two things are missing there:

- **Threads:** `parallel.rs` does one after the other.
- **Network:** `studio-link/src/browser.rs` takes the place of `network/`. The service cannot wait for an answer, so
  reading `/web/<address>` fails first, the page fetches it, and then asks the same request again.

`Start.folder` is `null` there, and the service sends no kinds of devices and no receiver. That is how the interface
knows what to hide.

## Tests

| | |
|---|---|
| `just check` | Everything below except for the virtual Mako. CI runs the same |
| `just test` | Rust and interface. Needs no logger and no web view |
| `just test-device ../mako-sim` | Pairing, copying and receiving with a [virtual Mako](https://github.com/cornera-org/mako-sim), which has to be built first. CI does this, too |

The Git hooks run the parts that fit the changed files.

## Releases

1. Change `version` in `Cargo.toml`, and push it with `Cargo.lock`.
2. A signed tag such as `v0.1.0` builds the installers, starts them on Windows and macOS, and puts them into a draft.
3. Publishing the draft also renews [studio.cornera.net](https://studio.cornera.net).

`tools/notices.mjs` collects the licenses of libraries and fonts for the installers and the page.
