# Changelog

All notable changes to gUI will be documented in this file.

## 1.0.0

### Changed

- **Marco zero no npm**: o gUI recomeça no npm como `@gadevsbrazil/gui`, numa conta nova, e esta 1.0.0 é o ponto de partida dessa nova fase. Ela contém todo o trabalho do projeto até aqui — incluindo tudo o que estava registrado abaixo como 1.3.0, que nunca chegou a ser publicado. O repositório no GitHub continua o mesmo (`gadevsbr/gUI`); só o pacote npm muda. O pacote antigo, `@bragamateus/gui` (publicado até a 1.2.5), será depreciado apontando para `@gadevsbrazil/gui`, sem ser despublicado — quem já depende dele continua funcionando, mas instalações novas devem usar o nome novo: `npm install @gadevsbrazil/gui`.

- **Website and demos refreshed**: the GitHub Pages home/docs, runtime demo, e-commerce showcase, and browser benchmark harness now share a "bench instrument" identity — signal-green/amber channels on warm ink, oscilloscope graticule, Archivo + Instrument Serif + IBM Plex Mono, sharp-cornered plates with registration ticks and instrument-key buttons — while remaining built entirely with the gUI runtime. The home adds a theme toggle, measured happy-dom benchmark snapshot with explicit caveats, honest limits, and updated API coverage; the runtime demo makes DOM-write types and keyed/disposal behavior easier to inspect; the e-commerce demo improves catalog/cart states and checkout feedback; the benchmark harness adds update-in-place, add/remove-one, and filter-toggle scenarios alongside the original microcases. The runtime demo also normalizes its cross-page links for the published `/demo/` layout, so home, e-commerce, and benchmark navigation works both locally and on GitHub Pages.

## 1.3.0 - 2026-12-10

### Fixed

- **`createResource` race condition**: stale fetches can no longer overwrite newer results. Each refetch gets a sequence number (stale resolutions and errors are ignored, `loading` is only cleared by the latest request) and an `AbortController` — the previous fetch is aborted on refetch, and a pending fetch is cancelled when the source changes or the owner is disposed. The fetcher now receives `{ signal }` as its second argument.
- **Flush shielding**: an effect that throws no longer cancels the rest of the flush. Each job is wrapped in try/catch, the error is reported with the subscriber label via `console.error`, and the batch continues. Failed effects can recover on the next update.
- **DOM instrumentation is now lazy**: with no `setDomUpdateHook` listener and no inspector subscribers, `emit()` returns before building the event object or calling `describeActiveExecution()`, and `removeNodes` no longer calls `getBoundingClientRect()` per removed node. Instrumentation only costs when it is actually active.
- **Template attribute interpolation**: partial attribute values now work — `class="btn ${...}"` is reactive in v1. The parser uses a quote-aware scanner that ignores `<`/`>` inside quoted attribute values, and an apostrophe in text (e.g. `It's`) can no longer open a phantom attribute value. A second interpolation in the same attribute value is resolved once as static text with a clear warning instead of silently breaking. Interpolations that cannot be located (e.g. inside a comment or `<script>`/`<style>`) now warn loudly instead of silently disappearing.

### Performance

- **Hot-path: lazy runtime events**: with no runtime listeners subscribed, signal writes, computed refreshes and subscriber flushes no longer build event payloads (`describeRuntimeNode`, `Array.from` + map over sources) or call `performance.now()` — the work only happens when the inspector/devtools are actually listening. Event format is unchanged.
- **Hot-path: no `Array.from` in invalidation/disposal**: `invalidateSubscribers` and `disposeOwner` iterate the Sets directly instead of copying them on every write/dispose.
- **Hot-path: version snapshotting by reconciliation**: `captureSourceVersions` no longer clears and rebuilds the whole Map on every execution — it deletes stale entries and only updates versions that changed.
- **Hot-path: lazy owner collections**: `children` / `disposables` / `contexts` of an owner start as `null` and are only allocated on first use.
- **Hot-path: DOM emit guarded at the call site**: `setTextContent`, `setAttributeValue`, `insertNodesBefore`, `appendNodes` and `removeNodes` no longer allocate the event payload object when nobody is observing DOM updates.
- **Benchmark, before → after** (median of 4 runs, each median of 7 rounds, happy-dom): text burst 1,99 → **0,75 ms (2,65×)** — confirmed the 0,5–1,0 ms estimate, now in the same band as React/Vue/Solid; keyed reorder 2,75 → 2,76 ms (**no change** — the −20–40% estimate was wrong, cost is dominated by DOM moves); scoped disposal 6,44 → 5,42 ms (**1,19×**, below the −30–50% estimate and within VM variance). Details and variance notes in `benchmark/README.md`.
- **Hot-path: path-based part location** (`gui/rendering/templateCompiler.js`, profile-driven): `compileTemplate` computes the child-index path to each part once; `locateTemplateParts` follows the paths (O(depth) per part) instead of two TreeWalker passes + 3 Maps + `Array.from(attributes)` per instantiation, and returns `[]` immediately for templates with no parts. Falls back to walkers when a definition has no path or verification fails. Steady-state disposal improved ~10–20% (1,74–1,79 → 1,50–1,58 ms per 80-cycle round); the keyed reorder number did not move beyond variance — the scenario is GC-bound on record churn (29,8% self-time), not on part location. Full profile findings, discarded optimizations and methodology notes in `benchmark/profile.md` and `benchmark/README.md`.

### Added

- **`ErrorBoundary({ fallback, children })`**: a minimal error boundary for templates. If rendering the children throws synchronously, or an effect inside the subtree throws during the flush, the subtree is disposed and `fallback` renders instead. `fallback` can be a static value or a function that receives the error.
- **Compiler source maps**: the Vite plugin now returns a real source map (`map` instead of `null`), built with a dependency-free VLQ encoder. The transform only inserts `() => (` and `)`, so each generated line maps to the same original line. The compiler also stops wrapping expressions that use `await`/`yield` at any depth (e.g. `Promise.resolve(await x)`), which would have generated invalid code in a sync arrow.
- **Comparative benchmark**: `benchmark/compare.mjs` (`npm run benchmark:compare`) runs the same 3 scenarios (text burst, keyed reorder, scoped disposal) for gUI, SolidJS 1.9, React 18 and Vue 3 in Node + happy-dom, with MutationObserver write counts and honest methodology notes in `benchmark/README.md` and raw numbers in `benchmark/results.json`. Compared frameworks are devDependencies of the benchmark only.
- **Comparative benchmark: 3 realistic scenarios** (`updateInPlace`, `addRemoveOne`, `filterToggle`): same 240-row base and window of 10, same methodology, for all 4 frameworks. Medians of 4 executions (happy-dom): update in place gUI **0,19 ms** (fastest — Solid 0,49, React 0,25, Vue 0,50); add/remove one gUI 0,96 ms (Solid 0,55, React 0,53, Vue 0,81); filter toggle gUI 1,91 ms (Solid 1,24, React 1,01, Vue 1,23). Honest reading in `benchmark/README.md`: the gap shrinks — and reverses — when updating existing rows, and persists where records are created, because per-record allocation is still the cost. No runtime or public API change; benchmark-only work.

### Changed

- **README documents known limitations**: router singleton, `defineElement` losing state when its node moves in the DOM, template attribute interpolation limits (v1), no SSR/hydration, and errors outside an `ErrorBoundary` being only logged.
- Expanded compiler test coverage (`test/compiler/transform.test.js`): regex vs. division, nested templates, escaped `${}`, comments containing backticks, `html` used as a bare identifier, `await` at any depth, and source-map position assertions with a VLQ decoder.

### Out of scope (deliberate)

- **SSR and hydration** remain long-term roadmap items, only with real demand — not in this release.

## 1.2.5 - 2026-04-11

### Added

- **Native Web Components (`defineElement`)**: A factory that wraps gUI reactivity inside standard `HTMLElement` Custom Elements.
  - Generates reactive `props` stores that automatically sync with HTML attributes.
  - Creates transparent getters/setters on the element so JS property updates (`el.myProp = 10`) immediately trigger the reactive layer.
  - Inherits the `mount`/`unmount` system, meaning completely self-cleaning `disconnectedCallback` garbage collection.

### Fixed

- **Critical Compiler Attribute Bug**: Fixed an internal parser bug in `templateCompiler.js` where multiple reactive attributes on the same tag (e.g. `<div id=\${...} class=\${...}>`) were silently failing interpolation due to context chunk loss. The engine now correctly analyzes full markup accumulation.

## 1.2.4 - 2026-04-11

### Added

- **Zero-Build Native Router**: Official client-side router avoiding large third-party bundles for SPAs.
  - `Router({ mode: 'hash' | 'history', fallback }, routes)` wrapper.
  - `Route({ path }, children)` matcher supporting capture groups e.g. `/users/:id`.
  - Helpers `push(path)`, `replace(path)`, and `useRouter()`.

## 1.2.3 - 2026-04-11

### Changed

- Refreshed `npm-readme.md` so the npm package page matches the current `1.2.x` API surface, zero-build positioning, and release notes.

## 1.2.2 - 2026-04-11

### Added

- `createStore()`: Nested reactive proxy supporting state reads without getter wrappers (`${store.count}`).
- `batch()`: Suspends the microtask scheduler and groups multiple signal writes into a single synchronous flush.
- `createResource()`: Wraps asynchronous side-effects in a reactive store (`loading`, `value`, `error`) that recalculates natively on dependency updates.
- `on()`: Ergonomic helper simplifying two-way data-bindings for native input events.
- Added all new primitives to `index.js`, `index.d.ts` and the main website API reference.

## 1.2.1 - 2026-04-07

### Changed

- Refreshed the GitHub and npm READMEs to match the current `1.2.x` public API, package names, and installation guidance.
- Republished the package so the npm package page reflects the updated README content.

## 1.2.0 - 2026-04-07

### Added

- Comprehensive unit test suite with 180+ tests using Vitest and `happy-dom` to ensure rigorous DOM rendering, fine-grained reactivity graph and compiler stability. 
- Official `@bragamateus/gui/devtools` inspector with exact DOM overlays and runtime timeline.
- `subscribeDomUpdates()` for multi-listener DOM write subscriptions.
- Runtime event instrumentation for signal writes, computed refresh/invalidation, subscriber flushes, cleanup, and owner disposal.
- Built-in inspector integration across the docs site, runtime demo, and benchmark harness.

### Changed

- DOM update payloads now include timestamps, origin subscriber metadata, and structural `move` events.
- The package exports now include `@bragamateus/gui/devtools`.
- README, npm README, roadmap, and site content now document the visual inspection workflow.

## 1.1.0 - 2026-03-29

### Added

- Keyed `list()` reconciliation with stable per-item ownership.
- Scoped disposal for dynamic subtrees and nested effects.
- A browser benchmark harness covering batched text updates, keyed reorder, and cleanup cycles.
- Optional compile-assisted templates with Vite and esbuild integration.
- Compiler smoke checks as part of `npm run check`.

### Changed

- Expanded package exports with `@bragamateus/gui/compiler`.
- Updated GitHub and NPM READMEs to document the compiler workflow and the `1.1.0` release.
- Moved the roadmap forward to focus on devtools, diagnostics, context helpers, and SSR/hydration.
