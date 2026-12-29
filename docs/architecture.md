# TTN Chords — Architecture & Design Decisions

The lasting design record: what the app is, why the stack is what it is, the
data model's invariants, and how the major subsystems are built. For the code
map and day-to-day conventions see [CLAUDE.md](../CLAUDE.md); for the cloud data
model + RLS see [supabase-schema.md](supabase-schema.md); for deploying and
configuring the backend see [operations.md](operations.md).

---

## 1. Product pillars

1. **Songs first.** Fast CRUD, fast bulk entry, clean reading view.
2. **Accurate music.** ChordPro-compatible model with **beat-accurate timing**
   (down to 1/16 and finer) as a first-class, optional layer.
3. **Playable.** Clickable chord names → chord charts for the user's instrument
   (guitar, ukulele, bass, piano to start; user-extensible).
4. **Printable.** A report generator that lays out songs, charts, logos/images
   and rhythm patterns across **multiple pages**, exported to PDF.
5. **Cloud-backed.** Supabase is the source of truth (auth, user content, paid
   song bundles); Square handles payments. The app started local-first
   (IndexedDB + JSON/ttn-backup) and was migrated; Dexie remains only as a local
   cache.

---

## 2. Stack & key decisions

| Concern        | Choice                                  | Notes |
| -------------- | --------------------------------------- | ----- |
| Build/UI       | Vite + React 18 + TypeScript (strict)   | Mirrors ttn-list. |
| Styling        | Tailwind, mobile-first, `darkMode:class`| One responsive layout; light/dark from day one. |
| Theming        | CSS-variable **accent** token           | User-selectable accent (Settings); `accent` + `accent.fg` re-theme the app. See `src/lib/accent.ts`. |
| Routing        | react-router-dom v6                      | `BASE_URL` basename for GitHub Pages. |
| Backend/auth   | **Supabase** (`@supabase/supabase-js`)  | Single source of truth — Postgres + Row-Level Security + Auth + Edge Functions. Browser uses the ANON key only; privileged writes run in Edge Functions with the service-role key (Edge-secret-only). **One project (`ttn-chords`)** for both local dev and the deployed build. See [supabase-schema.md](supabase-schema.md). |
| Payments       | **Square** (hosted checkout)            | Dynamic per-user checkout links minted by the `create-checkout` Edge Function; `square-webhook` grants the entitlement. CAD. See [operations.md](operations.md). |
| Persistence    | Dexie (IndexedDB)                        | Holds device-only data (rhythms, reports, instruments, chord sounds, settings) and, in **guest mode**, the guest's songs + setlists + riff library. Signed-in users' songs/setlists go to the cloud; no two-way sync. |
| Guest mode     | `src/lib/guest.ts` flag (localStorage)   | "Continue as guest" on the sign-in screen: no account, songs/setlists in the local Dexie tables. `src/db/cloud/songs.ts` / `setlists.ts` branch on `getOwner()` (a session always wins). Creating an account + Settings → "Import my local data" copies them up. Guests get no song notes, store, inbox or admin features. |
| Reorder/DnD    | @dnd-kit                                 | Sections, setlist entries, report blocks, arrangements. |
| PWA            | vite-plugin-pwa                          | Installable; update prompt (see CLAUDE.md). |
| Backup         | ttn-backup adapter                       | `appId: 'ttn-chords'`. The export UI was retired (it only snapshotted the local cache); the adapter contract stays intact. |
| Icons          | lucide-react                            | |
| ChordPro       | Custom parser/serializer (our model)    | No heavyweight dep; we need the beat-timing extension. |
| Chord charts   | Custom SVG renderer + bundled library   | Tuning-driven so new instruments need no code. |
| PDF engine     | **Browser print-to-PDF** (CSS `@page`)  | Zero deps; renders our React SVG chord/rhythm charts faithfully (a PDF library would mean redrawing every chart). The print view injects a per-template `@page` size + margin rule. Caveat: no CSS margin-box page counters in browsers, so `{page}`/`{pages}` resolve to **explicit-page** numbers (see §5.3). |
| Report drag/resize | **react-rnd** (floating blocks)     | Draggable + resizable boxes with a `scale` prop that fixes the cursor/zoom mismatch. Replaced hand-rolled pointer dragging (which selected text and lagged). Flow-block reordering still uses @dnd-kit. |
| In-app help    | **react-markdown** + **remark-gfm** + **@tailwindcss/typography** | Renders `src/content/help/*.md`, inlined at build via `import.meta.glob`. 3 deps vs. hand-rolling a Markdown renderer — chosen for GFM correctness and consistency with other TTN apps. |
| QR codes       | **qrcode-generator** (MIT, no deps)     | Encodes a group's share link; `components/ui/QrCode.tsx` draws the module grid as React SVG. ~20 KB vs. hand-writing a QR encoder (Reed–Solomon, masking) — not worth owning. |

> **No new top-level deps** without adding a row here and noting the tradeoff.

---

## 3. Data model

Source of truth: [`src/types.ts`](../src/types.ts). Local tables:
[`src/db/schema.ts`](../src/db/schema.ts). Cloud tables:
[supabase-schema.md](supabase-schema.md) (songs/setlists are stored as a JSON
`content` aggregate, so new optional song fields need no SQL migration).

```
Song ── difficulties[] (SongDifficulty: level 1–5 + sections[] pool + arrangement[])
        └ sections[] ── lines[] ── events[] (ChordEvent: chord + charIndex + optional beat)
Setlist ── entries[] (songId + difficultyId? + per-performance transpose/capo/notes)
RhythmPattern (reusable strum grid; attached to sections) · RhythmSymbol (user strokes)
Instrument / ChordDefinition (user-defined only; bundled ones are static data)
ReportTemplate ── pages[] ── blocks[]
Photo (Blob) · AppSettings (singleton)
```

### Timing model (the important bit)
- A `ChordEvent` carries an optional **`beat: { n, d }`** — an *exact rational*
  number of quarter-note beats from the start of its section. Rational, not
  float, so 1/16s, triplets and dotted values are exact and round-trip.
- This is **forward-compatible with full notation**: a position-only event
  becomes a full note later by adding an optional `duration` (+ rests, ties).
  Nothing stored has to change meaning — additive only. `RhythmPattern` can grow
  to per-string notation the same way. **This door is intentionally left open.**

### ChordPro beat syntax
Our one extension to ChordPro is an optional `@beat` suffix inside a chord
bracket — an exact onset in **quarter-note beats from the start of the section**:

- `[G@2]` — integer beat.
- `[C@1.5]` — decimal; snapped to an exact rational (1/16 + triplet denominators).
- `[Am@3/2]` — explicit fraction.
- `[@2]` — empty chord = a rhythm-only onset (a strum/hit, no chord change).
  Placed on a lyric syllable it doubles as a **lyric anchor**: it pins that
  syllable to the beat (written by Tag lyric beats, `lib/lyricBeats.ts`).

The display anchor (`charIndex`) and the metric onset (`beat`) are independent.
Standard ChordPro without `@` parses exactly as before.

### Difficulty variants
A Song holds `difficulties: SongDifficulty[]` (always ≥1), each a level-1–5
variant with its **own** sections and beat timing. Resolve with `lib/song.ts`
`sectionsOf()` / `getDifficulty()`. Pre-v3 songs migrated their flat `sections`
into one level-3 default variant (Dexie v3).

### Arrangements (sections are a pool)
`SongDifficulty.sections` is a POOL of unique parts; `arrangement[]` is the play
order and *references* parts by id, so a chorus is authored and beat-tagged once
and played many times (per-occurrence `repeat` / `transpose` / `notes`).
**Absent or empty means "pool order, once each"** — so older songs need no
migration. Resolve with `arrangementOf()` / `slotsOf()`. Two indices:
`sectionIndex` (pool — what `lib/beatEdit` writes to, so editing one occurrence
retimes all) and `slotIndex` (performance order — the index into
`Timeline.sections`). `TimelineItem.id` repeats across occurrences; key React off
`TimelineItem.key`. `pruneArrangement` on save guarantees no dangling ids.

### Chord grids
`Section.grid?: string` is a bar-grid authoring source
(`| G | C | Am  D | G . . C |`, `|: G | C :| x4`, `%` repeats a bar,
`-`/`.`/`/`/`_` hold slots). A bar's tokens split it into equal slots. It
compiles (`lib/chordGrid.ts`) to ordinary beat-only `ChordEvent`s with
**deterministic** ids (`<sectionId>:g:<bar>:<slot>`) so autosave doesn't churn
identity. The compiled events stay canonical; the grid is a source you recompile
from (like `Song.source`). `eventsToGrid` is approximate (can't recover `%` or
repeat brackets).

### Groups, submissions & share links
**Groups** (`db/cloud/groups.ts`, migration 0008) are how shared songs reach
people. A group *is* a bundle row; songs are **linked** into it
(`bundle_songs`, many-to-many), so one song can sit in several groups and an
edit shows everywhere. Shared songs are owner-less `songs` rows. A group is
**public** (everyone, guests included — the built-in **Everyone** group starts
public) or **restricted** (access by purchase, access code, admin grant, or
share link — all `entitlements`); the admin can flip either way. **Listed**
puts a group in the Store (priced groups are the old "bundles"). RLS reads a
shared song when it is linked into a group the caller can access
(`can_read_shared_song`). The Songs tab shows the user's own songs, then one
section per group they can see (Everyone first), read-only with **Make my own
copy**; admins can edit shared songs and see unlinked ones.

**Share links**: a group can have one secret token (`group_links`, admin-only —
the bundles table is world-readable, so the token can't live there). Its URL
`/g/<token>` (and the QR code the group editor draws) opens a public page with
just that group's songs — no session needed (`group_by_token` RPC). Signed-in
visitors can **Add to my Songs** (`join_group_by_token` → an entitlement,
source `link`); guests keep the token in localStorage and their song lists merge
the RPC's songs in. A new token kills old links/QR codes.

**Submissions** (`db/cloud/reviews.ts`, migration 0007): anyone can submit one
of their songs; the submission is a **snapshot**, so the author keeps editing
their copy. Signed-in users submit as themselves; guests anonymously, keeping
the submission ids in localStorage and reading status via an RPC. The database
caps submissions **under review** (pending or changes requested) at 10 per
submitter, all guests sharing one bucket. Admins work the queue at **Reviews**
(`/admin/reviews`, nav badge = pending): the snapshot renders with the song
page's own layout (`SongSheet preview`); **Approve** publishes it into the
chosen groups (Everyone by default) — an approved *update* of the same song
replaces its shared copy — **Request changes** (signed-in submissions only)
comments and sends it back, **Decline** ends it. The submitter's own copy then
carries the **Shared** badge and the shared copy is hidden from their list.

### Riffs (tabs)
A **riff** is a short tab for guitar, ukulele (high/low G), baritone or bass
(`Riff` in `types.ts`; pure logic in `lib/riff.ts`, tested). It is `bars[]`
(each with its own grid: quarters, 8ths, triplets, 16ths, 16th triplets) plus
`notes[]`. A note is a string (physical index, thickest first, the Fretboard
tool's order) + fret + an exact `Beats` onset from the riff start, with optional
`dur` and techniques: `link` from the previous note on that string (hammer-on,
pull-off, slide, tap), `bend` (semitones) + `release`, `vibrato`, `harmonic`,
`ghost`, `dead` (x), `palmMute`. Several notes on one beat make a double-stop /
chord. Changing a bar's grid snaps that bar's notes to the new steps.
- **Library:** Drills & Skills → Riffs is the user's personal riff library — the
  cloud `riffs` table (migration 0009), or the Dexie `riffs` table (v5) for
  guests. It's where riffs are written (`components/riffs/RiffEditor`) and
  practised (`components/riffs/RiffPractice`: tab + fretboard lit at the exact
  string/fret on the metronome clock; tempo, count-in, once/loop, loop a range
  of bars with the rest faded, optional rest bar between repeats, and a
  session-only **Key −/+**: `moveRiffToKey` slides the whole shape along the
  neck, falling back to the same key an octave the other way when the direct
  move runs off the neck; keys that fit neither way are skipped. An optional
  `Riff.key` lets it read "A → B" instead of semitones).
- **Shared riffs** (migration 0010): admins can mark a library riff `shared`
  (a column, guarded by a trigger so only admins can change it). Shared rows are
  readable by everyone, guests included, and show as "Shared riffs" under
  Drills & Skills → Riffs (`sharedRiffsList`); others can practise them or copy
  one into their own library. Admins can edit/delete any shared riff (saves keep
  the original `user_id`).
- **In songs:** a song carries **copies** in `Song.riffs` (never references to
  library rows, so a shared song brings its riffs to everyone who can read it —
  same reason shared songs are owner-less copies). A part places one with
  `Section.riffs: { riffId, beat }[]`, so it plays every time the part plays
  (per difficulty variant, since sections are). `lib/timeline.ts` lays them on
  the absolute timeline (`Timeline.riffs`) and stretches a part's length to
  cover a riff that runs past its last chord. Playback (Highway + Prompter)
  schedules riff notes on the transport's AudioContext via `lib/riffCues.ts`
  (same `PlayMap` as chord sounds) unless `AppSettings.playRiffs === false`; the
  reading views mark where a riff comes in with **✱** and show it as tab, with a
  **Practise** link to `/songs/:id/riffs/:riffId/practise` (works on shared
  songs too, so students can practise a song's riffs).
- Sound comes from the Fretboard synth (`lib/fretboardAudio.ts`), extended with
  a `NoteTone` (legato attack, slide glide, bend/release ramps, vibrato LFO,
  dead/palm-muted damping, harmonic timbre).

### Bundled vs. user data
- Common chord charts and default instruments ship as **static data** in
  `src/lib/chords/`; the `instruments` / `chordDefinitions` tables hold only
  user-created or overridden entries. Guitar and ukulele resolve the basic types
  (maj, m, 7, maj7, m7, dim, sus2, sus4) in **every key** (`chords/voicings.ts`):
  the library shape matched by pitch (A# finds Bb), else guitar's standard
  movable E/A (and D for sus) forms moved up the neck as barres, else for
  ukulele the lowest four-string voicing sounding every chord tone within a
  four-fret span. Piano and bass compute from chord tones. The Chord Diagrams
  browser lists those seven types × 12 roots (bass: the 12 roots).
- **Starter library bundles** (`src/lib/library/`) are opt-in: syncing imports a
  bundle's songs as real rows. Conflicts (same title + artist) prompt overwrite
  vs. `_N` duplicate (`planBundleImport`, unit-tested).
- **Paid bundles** are a separate, cloud-side concept (Supabase `bundles` +
  entitlements) — see [supabase-schema.md](supabase-schema.md).

---

## 4. Auto-spacing
`lib/spacing.ts` derives the timing layer from the text instead of tapping it
in. Modes: `fixed` (N beats per chord), `line` (default — every lyric line
restarts on a downbeat) and `proportional` (onsets follow each chord's
`charIndex` within the line's bar span). `skipTimedSections` leaves hand-tagged
parts alone; `clearAllBeats` is the undo. Surfaced by `SpacingPanel` in the
editor and the tag-beats review toolbar.

---

## 5. Subsystems

### 5.1 Performance views (pluggable)
`src/lib/performance/` is a registry of self-registering view modules;
`PerformShell` owns all chrome (view switcher, transpose/zoom, metronome, wake
lock, setlist prev/next). A new reading view = a component implementing
`PerformanceViewProps` + `registerView()` — **zero shell changes**. Each view
declares `ViewCapabilities` so the shell shows only relevant controls (e.g.
`beatClock` hides px/sec auto-scroll for views driven by the transport).

The shell owns one metronome and passes a `Transport` (`getPosition` read off
the audio clock, tempo, time signature) to views. `lib/timeline.ts`
`buildTimeline()` flattens per-section beats into one absolute timeline
(effective tempo/time-signature per section, whole-bar rounding, arrangement
slots end-to-end). The **Highway** view scrolls locked to that transport, and
so does the **Prompter**: Beats-style rows (`lib/prompterRows.ts` — the song's
own lines or fixed N bars per row, lyrics split at word boundaries) shown a few
at a time, the sounding beat lit, rolling up one row so the glide lands on the
next row's first beat. Its motion is one rAF loop writing transforms directly;
React re-renders only per row/beat. **Tag beats** converts taps to section-relative beats snapped to 1/16.

The **Beats** view (experimental; `ScrollFrame` from the Scroll view with a
different line renderer) draws bar lines and a dot per beat step (quarter in
x/4, eighth in x/8) into the chord row. `lib/beatRow.ts` lays it out: timed,
anchored events (chords and lyric anchors) are exact (column, beat) fix points;
other beats are interpolated between them; the lyric is only ever padded where
the row can't physically fit. Each line's span runs from its first timed event
to the next line's, so a pickup and a held chord show.

**Tag beats & chords** (`/songs/:id/tag-grid`, `pages/songs/TagGrid.tsx`) puts
timing and chords onto a pasted lyric, previewed with the same layout. It opens
in *Lines* mode (the default; the editor's "Next: time lines & chords" button
links here with `?mode=lines&from=edit`, and `from=edit` makes Back/Save return
to the editor). **Lines** (`lib/lineTiming.ts`) times a whole line at once: a
line's *start* is its earliest timed event (a lyric anchor on its downbeat
syllable — words before it are an untimed pickup shown before the bar line),
and its *length* runs to the next timed line's start. Every edit is "compute
lengths, then `retime`": lines are laid end to end from the part's first start,
each line's events (chords included) shifted by its own delta, so changing one
line moves everything after it. An **instrumental line** is a lyric-less line
whose start is a beat-only event (`[@16]`). Because a part ends at its last
event's bar (`sectionEnd`/`passLength`), a last line longer than that gets an
**end marker**: an empty-chord event after the last letter on the part's final
beat step (`lyric[@31]`). Neither pins a lyric column —
`beatRow.isSyllableAnchor` (an anchor on a real letter) is what the layout,
chord placement and sing-along use; a chord-grid part is skipped by Lines mode
and fills (its grid is recompiled in the editor). *Lyrics*
mode: tap syllables in order to pin them to successive beats as lyric anchors
(`lib/lyricBeats.ts`) — works on a song with no chords, and gives every line its
place on the beat grid. **Sing along** (`pages/songs/SingAlong.tsx`,
`lib/singAlong.ts`) is the fast path for that: after a one-bar metronome
count-in you sing the chosen parts (or re-sing one line) and tap once per word —
words split on spaces *and* hyphens, so "hey-ey-ey" is three taps. Taps read
the metronome clock; only taps within 30% of a step of the chosen capture grid
(1/4 · 1/8 · 1/16, default 1/8) become lyric anchors — words tapped between
grid lines are passed over and estimated by the layout, as in manual tagging; a part's
beat 0 is the bar of its first word (count-in taps = pickup), shifted by whole
bars to agree with any chords already timed; a re-sung line keeps its start
beat. Anchors are replaced only on lines that got taps. *Chords* mode: select a beat (click a dot / arrow keys),
tap a palette chord (or 1–9); `lib/chordTagging.ts` puts it on the line whose
span holds the beat, at the anchored syllable's column or the layout's
estimate. **Patterns** (`Song.chordPatterns`, bar-grid syntax — written in
the editor's *Chord progressions* card as well as here, and insertable into a
grid part) fill a part from the selected beat to its end, replacing chords in
that range; each part heading (*Fill part*) and each timed line (*A▸*) fills
from its own start without selecting first. **Re-anchoring**: press-and-hold
a chord or beat dot in the chord row (`BeatChordLine` `reanchor`), slide along
the lyric and release to tie that beat to another letter —
`chordTagging.beatAnchor`/`reanchorBeat` keep the beat, move the chord (and
the lyric anchor sharing its beat) or turn a bare dot into a lyric anchor, and
only within the columns of the beat's timed neighbours on the line. A lyric
pickup into a part is the words before its first line's downbeat: they are
untimed, drawn before the bar line, and the Highway's lyric packets append
them to the previous part's last chord, so parts never need to overlap a bar. A chord placed on
an anchored beat keeps the anchor (ChordPro `[@4][D@4]the`), so removing the
chord brings the dot back. Known gaps: re-running Tag beats or Space treats
lyric anchors as ordinary rhythm events, and the Highway splits lyric packets
at them.

### 5.2 Rhythm patterns
A **custom model**: strum direction (down/up/mute/accent) has no standard in
ChordPro or other lightweight formats (ChordPro's `{sog}` grid carries
bars/beats/chords but no strum direction). `RhythmPattern` is a fixed grid
(`steps.length === beats * stepsPerBeat`) kept a strict subset of future
per-string notation. A `StrumStep` may carry a `customId` referencing a user
`RhythmSymbol`; a deleted symbol renders a placeholder.

### 5.3 Report generator (PDF, multi-page)
- **Block registry** (`src/lib/report/`): each block type self-registers a
  descriptor (`type`, label, icon, `defaultPlacement`, `defaultConfig`, `Render`,
  optional `Editor`). Adding a block = one module in `blocks/` + an entry in
  `blocks/index.ts`. Built-ins: song, text, chordChart, rhythm, image, spacer.
- **Two-tier placement**: `flow` blocks stack in the page column and reflow
  (one "Size" scale slider); `floating` blocks are dragged/resized with react-rnd,
  with x/y/w/h as **percentages of the content box** so they stay anchored when
  flow content spills.
- **Pages + pagination**: explicit pages; `useBlockHeights` measures flow blocks
  and the pure `paginate()` packs whole blocks onto physical sheets (never
  splitting one — matches print's `break-inside: avoid`). A block taller than a
  sheet offers **Sever to new page** (a song splits at the last section that
  fits). A shared `PageFrame` renders editor and print so geometry can't drift.
- **Geometry**: Letter/A4/Legal × portrait/landscape at 96dpi; editor = sheet 1:1.
- **Header/footer**: per-template left/center/right bands with
  `{page} {pages} {title} {date}` tokens + first-page-different. Rendered as
  in-flow bands (no browser support for margin-box counters), so **`{page}` is
  the explicit-page index**, not the physical sheet — the "spill caveat".
- **Live song references**: a song block stores `songId` + view options; a
  deleted song degrades to a placeholder.
- **Print view** (`/reports/:id/print`) is a top-level route outside the app
  shell that injects the `@page` rule and calls `window.print()`.

---

## 6. Backlog / parking lot
- **Import from a song URL** (e.g. Ultimate Guitar): CORS blocks direct fetches.
  Options: paste-the-page parser; optional user CORS proxy; site extractors behind
  a normalizer that outputs our ChordPro model. Imports are drafts.
- **Bulk song entry**: paste many songs (multi-song ChordPro / delimited batch) →
  preview → bulk create.
- **Branding & polish**: real icons + the PNG sizes the manifest lists, a11y, perf.
- **Admin-only for now** (beta, hidden from the nav and route-guarded by
  `RequireAdmin`): Reports, Store, Inbox. Re-open by dropping `adminOnly` in
  `src/components/layout/nav.ts` and the guard in `App.tsx`.
- **Public notes**: `is_public` sharing should be teacher/admin-only (see
  `src/pages/songs/SongNotes.tsx`).
- **Report polish**: per-physical-sheet headers/footers would need a paged-media
  polyfill (e.g. paged.js); manual page breaks inside a flow.
- **Reuse the report block registry** for a customizable on-screen song layout
  (deliberately not coupled yet).
- **More performance views**: fixed-line teleprompter, two-column.
- **ChordPro grid round-trip**: parse `{sog}`…`{eog}` on import and emit on export.
- **Lower-effort beat tagging**: tap line-starts only, correction mode,
  loop-and-listen, copy timing between parts/variants, groove stamps.
- **Social sign-in** (Google/Apple): test same-email account linking first.
- **Emailed receipts** (in-app inbox exists; Resend would send them).
- Audio playback / click track off the timing layer; computed guitar/uke chord
  shapes when no diagram exists.
