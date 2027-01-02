# AGENTS.md — studio

Rules for changes. What the parts are and how they work together: `docs/development.md`.

- `just check` has to pass. Add `just test-device ../mako-sim` after changes to `studio-link`.
- The repository is **public**, with its history and CI logs: no recordings, names, places or addresses of real people.
- A release needs a yes of the maintainer.

## Rules

- **Nothing about a product in the code.** Channel names, units, services, ports
  and formats of loggers go into `crates/studio-engine/catalog/*.json`
  (`docs/catalogs.md`). The interface says "device" or "logger".
- **Recordings stay as they came.** Files are copied into the library and never
  converted or changed. What is worked out goes into `session.json`, and has to
  be possible to work out again (`SUMMARY` in `library.rs`).
- `studio-engine` has no network, no interface and no global state. Behaviour
  goes there or into `studio-service`, not into `app/` or React.
- The service is the only thing that the interface talks to. Requests and
  replies are Rust types; `ui/src/service/types.ts` is generated, never edited.
- Values in SI or in the recording's unit stay inside of Rust. The service sends
  what is shown, so the interface never converts units.
- Images of maps only come from servers whose licence allows it, with their
  credit on the screen. `keep` in the catalog is for licences that let people
  store them. No tiles of Google: its terms forbid keeping them, and accounts in
  the European Economic Area get no satellite tiles at all.
- Compare laps by place along the track's line (`track.rs`), not by the distance
  that each lap drove.
- Lap times must match those of the loggers: `tests/laps.rs` has the values of
  mako-logger for the same recording.

## In a web page

- No new `cfg(target_family = "wasm")` if `ui/web/system.ts`, `parallel.rs` or `browser.rs` can do it.
- A request that reads the internet must not change anything before it has all answers, because it is asked again.
- All that a request changed is kept, or nothing of it (`ui/web/files.ts`).
- Below 900 pixels the panels are under one another and fingers scroll up and
  down over the plots. Check both widths after changing a screen.

## Speed

- The interface gets a whole lap of a channel once and keeps it. Zoom, pan and
  the cursor never ask the service.
- Draw a canvas only when something on it changed, through
  `ui/src/plot/frame.ts`. The cursor is a DOM element of its own and must not
  redraw plots. Only the open worksheet is mounted.
- Get what is likely to be next while nothing else happens (`ui/src/service/ahead.ts`).

## Text

Short and precise, in every language of `ui/src/i18n`; the built-in catalog has
the names of channels in the same ones. Values are larger than words. A formula
mistake tells where and what, not that something failed.
