# DJ Set Builder

A desktop + mobile web app that helps beginner DJs build a set list. It mines played
DJ sets into a transition graph, then lets you:

- **Shape the night.** Drag an energy curve and a BPM curve across the set (or start from a preset).
- **Pin must-plays.** Pin a track to a fixed slot, or leave it on "anywhere" and the builder puts it where it fits the curve best.
- **Fill the blanks.** A beam search fills the remaining slots with tracks that fit the curve and connect well. Each transition is labelled as **crowd-proven** (played back-to-back, with play and DJ counts) or an **untested pairing** that is harmonically sound.
- **Find underrated fillers.** The 💎 gem score finds tracks that several DJs play right next to big tunes but that are rarely played overall.
- **Swap any slot.** Swapping shows alternatives ranked on how well they mix *in from* the previous track and *out to* the next one.
- **Explore transitions.** Pick a track to see what DJs play after it and which untested pairings should work. Add a destination and **bridge finder** searches for 1–2 tracks that connect two songs that don't mix directly. This replaces trying every combination by hand.
- **Use your library.** Paste the songs you know, optionally tagged with BPM, key and energy. The Discovery slider moves from "only my library + proven mixes" to "pull in new tracks and try untested transitions".

Everything runs in the browser and data is saved in `localStorage`. There is no backend.

## Data

The app ships with a **synthetic demo dataset**: 420 fictional tracks and 320 generated sets
with energy arcs, harmonic mixing and hidden "signature" transitions. It lets the app work offline
and gives the mining engine realistic structure. You can turn it off on the **Data** tab.

Real data comes in through the **Data → Import tracklists** box:

```
# DJ Name - Set title 2026-06-14
01. Artist - Title (Extended Mix) [LABEL]
[12:30] Artist - Title
w/ Artist - Title
03. Artist - Title | 126 | Am | 8      ← optional BPM | key | energy
```

Numbering, timestamps, `[labels]`, `ID - ID` lines, "(Original Mix)" and "feat." are normalised
away, so the same song matches across sets. Imports can be exported and re-loaded as JSON.

**About 1001Tracklists:** it has no public API, and its terms of use prohibit automated scraping,
so this repo deliberately contains no scraper for it. The engine (`src/engine`) is plain
TypeScript with no DOM dependencies, so a licensed or permitted data source can feed
`buildGraph()` directly from a Node script or a backend.

## How the scoring works

| Piece | File | Idea |
|---|---|---|
| Harmonic rules | `src/engine/harmonic.ts` | Camelot wheel: same / ±1 / relative / energy-boost / diagonal / clash. Handles half/double-time BPM. Generates beginner mix tips. |
| Mining | `src/engine/graph.ts` | One pass over all sets builds edge stats (count, distinct DJs, near-misses, last date), per-track play stats and typical set position. Evidence saturates and favours *distinct DJs* over one DJ's repeats. |
| Transition score | `graph.ts › scoreTransition` | `0.78 × theory (key, BPM, energy) + 0.25 × crowd evidence`. A proven pair always beats an identical untested one, and a key clash stays penalised. |
| Discovery | `src/engine/recommend.ts` | Untested pairs are ranked by theory plus a two-hop signal: how often the crowd goes A→X→B. |
| Bridges | `recommend.ts › findBridges` | Pruned search over each track's strongest neighbours. Paths are scored on their mean hop and their weakest hop. |
| Set builder | `src/engine/builder.ts` | Beam search over slots: curve fit + transition score + pin/library/gem terms. Fixed pins are forced into their slots, and floating pins are forced in before the free slots run out. |

## Develop

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # engine unit tests (vitest)
npm run build      # static site in dist/ — host anywhere
```
