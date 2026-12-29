# CLAUDE.md

Notes for future Claude (or human) sessions working on this project.

> ☁️ **Supabase backend.** The app has migrated from local-first to a Supabase
> backend (auth, user data, commerce, admin + access codes, Square payments,
> inbox). It is in **beta with no real-world users**.

## Docs (in `docs/`, kept current)
- [docs/architecture.md](docs/architecture.md) — product pillars, stack
  decisions (the deps table), data-model invariants, subsystem design, backlog.
- [docs/supabase-schema.md](docs/supabase-schema.md) — cloud tables + RLS.
- [docs/operations.md](docs/operations.md) — env config, migrations, Edge
  Functions, Square, testing checklist. **Read before backend work.**

Update the relevant doc when a change alters what it describes. There is no
phase plan or status log any more — git history is the record of what was done.

## Supabase: ONE project only (read before any backend work)
- There is a **single** Supabase project: **`ttn-chords`** (the production one).
  Local `npm run dev` (via `.env.local`) and the deployed GitHub Pages build (via
  repo secrets) **both talk to it**.
- The old **`ttn-chords-dev`** project (ref `enhehzknoomaozsoelxc`) has been
  **deleted**. Never point at it, test against it, or tell the user to run SQL /
  deploy Edge Functions there. Git history that says
  "dev project" is historical — read them as `ttn-chords` now.
- Because local testing hits the live database:
  - New migrations go in `supabase/migrations/` (next number), must be
    **additive and idempotent** (`if not exists`, `create or replace`), and are
    run by the user in the `ttn-chords` SQL editor. Never write a migration that
    drops/truncates user data without flagging it loudly first.
  - Edge Functions are deployed to `ttn-chords` (Dashboard paste is the path that
    works; keep Verify JWT OFF for `square-webhook` only).
  - Test with throwaway test accounts; don't bulk-delete or rewrite rows to
    "reset" state.
  - Square: prefer sandbox secrets while testing payment changes; confirm with the
    user which mode (`SQUARE_ENVIRONMENT`) the project is currently in before
    suggesting a test purchase.

## Guest mode & admin-only areas
- Sign-in is optional: **"Continue as guest"** (`src/lib/guest.ts`) stores the
  guest's songs/setlists in the local Dexie tables. The functions in
  `src/db/cloud/songs.ts` / `setlists.ts` branch on `getOwner()`
  (`src/db/cloud/auth.ts`) — keep both paths working when changing them.
  Anything cloud-only (notes, bundles, notifications, admin) must cope with no
  user (return nothing / render nothing).
- **Reports, Store and Inbox are admin-only for now** (beta): `adminOnly` in
  `src/components/layout/nav.ts` + `RequireAdmin` routes in `App.tsx`.
- **Groups & submissions** (`src/db/cloud/groups.ts`, `reviews.ts`; migrations
  0007–0008): shared songs are owner-less `songs` rows LINKED into groups
  (bundles; `bundle_songs`). Public groups (the built-in "Everyone") are read by
  everyone incl. guests — keep that read path working without a session.
  Users/guests submit snapshots; admins review at **Reviews** and approve into
  groups. Share links `/g/<token>` (QR) are public pages (`GroupLink.tsx`).

## What this is
**TTN Chords** — a Supabase-backed PWA for a music teacher running **group
song-playing**. Author songs (lyrics + chords + rhythms), show clickable chord
charts for the player's instrument, group songs into setlists, and generate
printable multi-page PDF songbooks. Sibling to **ttn-list**; same stack,
conventions, and **ttn-backup** integration. See
[docs/architecture.md](docs/architecture.md) for the design rationale.

## Session rule that matters
- **Claude makes no git commits on this project.** When a task is done, write a
  proposed commit title + description for review instead of committing.

## Quick start
```bash
npm install
npm run dev          # http://localhost:5174
npm run build        # production build (also generates the service worker)
npm run preview      # serve the production build to test PWA install
npm run typecheck
npm run check        # lint + typecheck + test + build
```

## Stack
- **Vite + React 18 + TypeScript** (strict)
- **Tailwind CSS** — mobile-first, `darkMode: 'class'`, light/dark from day one
- **Accent theming** via CSS variables (`--accent-rgb` / `--accent-fg-rgb`) so a
  single Tailwind `accent` token re-themes everything; user picks it in Settings
- **react-router-dom v6** (basename = `import.meta.env.BASE_URL`)
- **Dexie** (IndexedDB) + **dexie-react-hooks** `useLiveQuery` — no backend
- **@dnd-kit** for reordering
- **vite-plugin-pwa** (`autoUpdate`)

## Code map
```
src/
  app/             App (routes), theme provider
  components/
    layout/        AppShell, Sidebar, BottomNav, Logo, nav (shared nav list)
    ui/            PageHeader, EmptyState (more per phase)
    chords/        chord-chart renderers (Phase 4) + ChordLineEditor
                   (tap-to-place chords over a lyric line)
    songs/         ArrangementEditor (performance order over the part pool),
                   SongRiffs (song riffs card + per-part riff placements)
    riffs/         TabView (SVG tab), RiffEditor, RiffFretboard, useRiffPlayer
                   (practice/preview playback), songPlayback (riff audio, ✱
                   markers + live tab strip for the reading views)
    inputs/        shared inputs (TagInput, TempoInput — click-to-type BPM,
                   ChordPalette — key-aware one-tap chords, SpacingPanel)
  db/
    schema.ts      Dexie database (versioned, all tables)
    repo.ts        typed CRUD + useLiveQuery hooks — components import from here
    exportImport.ts table-driven JSON export/import (base64 photos)
  lib/
    id.ts          newId()
    accent.ts      accent palette + applyAccent()
    tags.ts        tag normalize/add/remove
    ttnBackup.ts   window.TTNBackupAdapter install + restore opener
    chords/        bundled chord library + instrument defaults (Phase 1);
                   voicings.ts generates guitar/ukulele shapes for the basic
                   types in every key (tested)
    library/       static starter-library bundles + opt-in import planner (Phase 13)
    song.ts        difficulty-variant resolvers (sectionsOf/getDifficulty),
                   arrangement resolution (arrangementOf/slotsOf), uniqueChords
    spacing.ts     auto-distribute beats over a section's chords (Phase 15)
    chordGrid.ts   bar-grid chord authoring (`| G | C |`) → beat-only events
    chordproEdit.ts caret-aware ChordPro text edits (editor shortcuts,
                   incl. Enter-on-a-blank-line part split)
    music.ts       transpose / chord parsing (Phase 1) + diatonicChords
    timeline.ts    flatten per-section beats → one absolute beat timeline (Phase 12)
    beatRow.ts     chord row with bar lines + beat dots for the Beats view
                   (interpolates between chords / lyric anchors) (tested)
    prompterRows.ts Prompter view rows: song lines or fixed N bars per row
                   (splits lyrics at word boundaries), absolute beat spans,
                   lit-beat lookup (tested)
    lyricBeats.ts  Tag beats & chords (Lyrics mode): pin syllables to beats as
                   empty-chord "lyric anchor" events (tested)
    singAlong.ts   Sing-along lyric tagging: words (hyphens split) + taps on
                   the metronome clock → lyric anchors (tested)
    chordTagging.ts Tag beats & chords (Chords mode): place chords on beats,
                   fill a part with a bar-grid pattern (Song.chordPatterns) (tested)
    lineTiming.ts  Tag beats & chords (Lines mode): per-line lengths in beats,
                   downbeat syllable (pickups), instrumental lines, part-end
                   marker; edits = lengths → retime (tested)
    fretboard.ts   Fretboard tool: tunings, visible frets, scale/chord/interval
                   highlighting + degree colours (pure, tested);
                   fretboardAudio.ts is its press-and-hold synth (also
                   schedules notes on the metronome's clock for drills)
    scaleDrill.ts  Drills & Skills → Scales: pure timing model (count-in,
                   passes padded to bars, rest bars, key cycling) (tested)
    intervalQuiz.ts Drills & Skills → Interval training: interval names,
                   random question generation (root + target on the neck) (tested)
    progressionQuiz.ts Drills & Skills → Chord progressions: Roman numerals,
                   common progressions, question generation (tested)
    fretboardVoicing.ts playable major/minor chord shapes per fretboard
                   instrument (library open shapes → standard barres; bass
                   triads) (tested)
    riff.ts        Riffs (tabs): step grid per bar, exact-beat note edits,
                   techniques (h/p/slide/tap, bend, vibrato, harmonic, ghost,
                   dead, P.M.), sounds to schedule, practice timing (tested)
    riffCues.ts    song playback of riffs placed in parts: riff notes on the
                   transport clock (same PlayMap as chord sounds) (tested)
    chordpro.ts    ChordPro parse/serialize (Phase 2)
    help.ts        in-app Help loader (inlines content/help/*.md, ToC, slugs)
  content/help/    user-facing how-to guides (Markdown + frontmatter; ttn-docs)
  pages/           Songs, Setlists, Reports, Settings, Help (sub-routes per phase)
  types.ts         All entity types — one source of truth
```

## Data model (summary)
Full detail in `src/types.ts` and docs/architecture.md §3.
- **Song** → `difficulties[]` (each `SongDifficulty`: level 1–5 + its own
  `sections[]`) → `lines[]` → `events[]`. A `ChordEvent` has a chord symbol, an
  optional `charIndex` (ChordPro display anchor) and an optional **`beat: {n,d}`**
  — an exact rational number of quarter-note beats from the section start. That
  timing layer is forward-compatible with full notation (add `duration` later;
  additive only) — **do not break that invariant.** Resolve the active variant
  via `lib/song.ts` `sectionsOf()`/`getDifficulty()`; never read a removed flat
  `Song.sections` (migrated away in Dexie v3).
- **Sections are a POOL; `SongDifficulty.arrangement[]` is the play order** (Phase
  15). Entries *reference* a section by id, so a chorus is authored and
  beat-tagged once and played many times, each occurrence with its own
  `repeat`/`transpose`/`notes`. **An absent or empty `arrangement` means "the pool
  in order, once each"** — that's why pre-arrangement songs need no migration.
  Resolve it with `lib/song.ts` `arrangementOf()`/`slotsOf()`; never walk
  `sections` directly for playback, reading or PDF output. Two indices that used
  to be one: `sectionIndex` = pool index (what `lib/beatEdit` writes to, so an
  edit hits every occurrence) and `slotIndex` = performance order (the index into
  `Timeline.sections`). A `TimelineItem.id` is NOT unique on the timeline — key
  React off `TimelineItem.key`.
- **`Section.grid?: string`** is the authored bar-grid source for a
  chord-grid part (`lib/chordGrid.ts`). The COMPILED events in `lines` stay
  canonical — the grid is a source you recompile from, like `Song.source`. Grid
  compilation uses deterministic event ids so the editor's autosave doesn't churn
  identity. In the editor a part is either lyric-authored or grid-authored.
- **Setlist** → `entries[]` with per-performance `difficultyId?`/`transpose`/
  `capo`/`notes`.
- **Starter library** — static `SongBundle`s in `src/lib/library/`; opt-in sync
  imports them as real `songs` rows (admin-independent). See docs/architecture.md §3.
- **RhythmPattern** — reusable strum grid, attachable to sections.
- **Riff** — a short tab (bars × per-bar grid, notes = string/fret/exact beat +
  techniques). Library riffs live in the cloud `riffs` table (Dexie `riffs` for
  guests); songs hold **copies** in `Song.riffs`, placed in parts via
  `Section.riffs` (`{ riffId, beat }`). The song editor's `EditSection` must
  carry `riffs` through or autosave drops placements. See docs/architecture.md §3.
- **Instrument** / **ChordDefinition** — these tables hold **user-defined**
  entries only; the common chords + default instruments ship as static data in
  `src/lib/chords/` (versioned in code, kept out of backups).
- **ReportTemplate** → `pages[]` → `blocks[]` (Phase 8; multi-page is required).
- **Photo** (Blob), **AppSettings** (singleton `id:'app'`).

## Conventions
- **Never call Dexie directly from a component.** Go through `src/db/repo.ts`.
- **Reactive reads** use `useLiveQuery`.
- **IDs** are `crypto.randomUUID()` via `newId()` — generated in the repo.
- **Dates** are unix-ms numbers in the DB; format only at the view layer.
- **Photos** are `Blob` in IndexedDB; base64 only on JSON export/import.
- **Tailwind classes only**; `style={{}}` only for genuinely dynamic values.
- **One responsive layout** for mobile + desktop — never two parallel UIs.
- **No new top-level deps** without updating docs/architecture.md §2 and explaining the
  tradeoff.
- **Bump the Dexie version** in `schema.ts` + add a migration on any stored-shape
  change. Non-indexed fields can be added freely; new indexes/renames need a bump.

## ttn-backup
`src/lib/ttnBackup.ts` installs `window.TTNBackupAdapter` (`appId: 'ttn-chords'`)
so the cross-app **ttn-backup** utility can snapshot/restore via a hidden
same-origin iframe. `App.tsx` calls `installTtnBackupAdapter()` on mount;
Settings has a "Restore from ttn-backup" button (`openTtnBackupRestore()`). The
adapter's `importData` reuses `parseExportPayload` + `importData(payload,
'replace')` and reloads. `index.html` loads `/ttn-backup/client.js`.
**Keep the JSON export shape and the adapter contract stable** — they are the
backup format.

## PWA notes
- Manifest lives in `vite.config.ts`. `base` = `/ttn-chords/` (GitHub Pages).
- Icons in `public/` are **placeholders** (SVG only). Real branded icons + the
  PNG sizes the manifest lists land in Phase 11.
- Inline `<script>` in `index.html` applies theme + accent before React mounts
  to avoid a flash — mirror any change there in `src/app/theme.tsx` /
  `src/lib/accent.ts`.
- **Updates:** `registerType: 'prompt'`. No manual version bump is needed — the
  hashed bundle changes every build, so each deploy yields a new `sw.js`.
  `src/components/PwaUpdater.tsx` (`useRegisterSW`, mounted in `App`) registers
  the SW, re-checks on focus + every 30 min, and shows a "new version available
  → Refresh" pill so a deploy surfaces while the app is open instead of only on
  the next cold reopen.
