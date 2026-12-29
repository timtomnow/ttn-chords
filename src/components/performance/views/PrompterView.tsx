// "Prompter" performance view: a blend of the Beats view (chord row with bar
// lines and a dot per beat, over the lyric) and the Highway (locked to the
// metronome clock, count-in, loop, chord sounds). It shows a few rows at a time
// — the current one large, the next ones smaller beneath it — lights each beat
// as it sounds, and rolls the stack up one row as the music reaches the next
// line: the glide starts during the last beat of the row and lands exactly on
// the next row's first beat, so you never read a line that's still moving.
//
// Rows come from `lib/prompterRows.ts`: the song's own lines, or a fixed number
// of bars per row (for a wide monitor or a phone). While stopped, step through
// the whole song (arrows, wheel, swipe, or tap an upcoming row) to choose where
// playback starts. Motion is driven by one rAF loop writing transforms straight
// to the row elements; React re-renders only when the row or lit beat changes.
// Registers itself with the performance-view registry.

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronUp, Repeat, Rows3, Settings2 } from 'lucide-react';
import { saveSettings, useChordSounds, useSettings } from '@/db/repo';
import { ClickableChord, type ChordClick } from '@/components/chords/ChordLine';
import { useChordAudio } from '@/components/tools/useChordAudio';
import { buildRiffCues } from '@/lib/riffCues';
import {
  RiffNowStrip,
  riffNowAt,
  sameRiffNow,
  useRiffAudio,
  type RiffNow,
} from '@/components/riffs/songPlayback';
import { DEFAULT_CHORD_SOUNDS } from '@/lib/chordAudio';
import { buildChordCues, chordHits, type PlayMap } from '@/lib/chordCues';
import { transposeChordSymbol } from '@/lib/music';
import { buildPrompterRows, litBeat, rowAt } from '@/lib/prompterRows';
import { registerView } from '@/lib/performance/registry';
import type { PerformanceViewProps } from '@/lib/performance/types';
import { occurrenceLabel } from '@/lib/song';
import {
  DEFAULT_TEMPO,
  DEFAULT_TS,
  buildTimeline,
  hasAnyBeats,
  quarterBeatsPerBar,
} from '@/lib/timeline';
import type { BeatLineLayout } from '@/lib/beatRow';
import type { AppSettings } from '@/types';

/** Size of each visible row relative to the current one (index 0). */
const SCALES = [1, 0.74, 0.64, 0.58];
/** Opacity of the upcoming rows. */
const DIM = 0.55;
/** Line height of each text row, in em. */
const LH = 1.3;
/** Space between rows (room for a part label), in em of the row above. */
const GAP = 0.75;
const PAD_X = 20;
/** Row font size (px) per unit of the shell's zoom (`fontScale`). */
const ZOOM_PX = 16 * 2.2;
/** How long the roll to the next row takes (capped at one beat). */
const GLIDE_S = 0.6;
/** How far ahead of the clock chord sounds are queued, in seconds. */
const CHORD_LOOKAHEAD_S = 0.2;
const COUNT_IN_BARS = [0, 1, 2, 3, 4];
const BARS_PER_ROW = [0, 1, 2, 3, 4, 6, 8];
const LINE_COUNTS = [0, 2, 3, 4];
/** Stage height (px) from which "Auto" shows three rows instead of two. */
const TALL_STAGE = 480;

const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

type Anchor = { y: number; sc: number; op: number };
/**
 * `f` is the font size (px) of a full-size row slot. A row too wide for the
 * screen at `f` shrinks on its own (`rowFont`) instead of shrinking every row.
 */
type Geometry = { f: number; topPad: number; anchors: Anchor[]; maxScale: number };

/**
 * Where each visible slot sits. `anchors[s + 1]` is slot s, for s = -1 (just
 * rolled off the top) … n (about to roll in at the bottom); a row's position
 * between two slots is interpolated, which is what makes the roll smooth.
 */
function geometry(h: number, n: number, fontScale: number): Geometry {
  const topPad = Math.max(44, h * 0.09);
  const scales = SCALES.slice(0, n);
  const units = 0.5 * GAP + scales.reduce((sum, sc) => sum + sc * (2 * LH + GAP), 0);
  const byZoom = fontScale * ZOOM_PX;
  const byHeight = (h - topPad - 8) / units;
  const f = Math.max(10, Math.min(byZoom, byHeight));
  // The zoom past which nothing would grow: the rows must fit the height.
  const maxScale = Math.floor((byHeight / ZOOM_PX) * 100) / 100;

  const anchors: Anchor[] = [];
  const y0 = topPad + 0.5 * GAP * f;
  anchors.push({ y: y0 - (2 * LH + GAP) * f, sc: 1, op: 0 });
  let y = y0;
  scales.forEach((sc, k) => {
    anchors.push({ y, sc, op: k === 0 ? 1 : DIM });
    y += sc * (2 * LH + GAP) * f;
  });
  anchors.push({ y, sc: scales[n - 1] * 0.9, op: 0 });
  return { f, topPad, anchors, maxScale };
}

function frameAt(anchors: Anchor[], s: number): Anchor {
  const last = anchors.length - 2; // max slot index
  if (s <= -1) return anchors[0];
  if (s >= last) return anchors[anchors.length - 1];
  const i = Math.floor(s);
  const t = s - i;
  const a = anchors[i + 1];
  const z = anchors[i + 2];
  return { y: a.y + (z.y - a.y) * t, sc: a.sc + (z.sc - a.sc) * t, op: a.op + (z.op - a.op) * t };
}

function applyFrame(el: HTMLElement, fr: Anchor) {
  el.style.transform = `translate3d(-50%, ${fr.y.toFixed(2)}px, 0) scale(${fr.sc.toFixed(4)})`;
  el.style.opacity = fr.op.toFixed(3);
  el.style.visibility = fr.op < 0.01 ? 'hidden' : 'visible';
}

function PrompterView({
  song,
  difficultyId,
  transpose,
  preferFlats,
  fontScale,
  transport,
  onChordClick,
  onMaxFontScale,
  headerSlot,
}: PerformanceViewProps) {
  const navigate = useNavigate();
  const settings = useSettings();
  const stageRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);

  const [size, setSize] = useState({ w: 0, h: 0 });
  const [charRatio, setCharRatio] = useState(0.6);
  const [barsPerRow, setBarsPerRow] = useState(() => settings?.prompterBarsPerRow ?? 0);
  const [linesPref, setLinesPref] = useState(() => settings?.prompterLines ?? 0);
  const [countInBars, setCountInBars] = useState(() => settings?.prompterCountInBars ?? 1);
  const [looping, setLooping] = useState(false);
  const [startRow, setStartRow] = useState(0);
  // The row the rendered window is built from (follows the clock / navigation).
  const [base, setBase] = useState(0);
  const [lit, setLit] = useState<{ row: number; beat: number } | null>(null);
  const [countIdx, setCountIdx] = useState(-1);

  const defaultTempo = settings?.defaultTempo ?? DEFAULT_TEMPO;
  const defaultTs = settings?.defaultTimeSignature ?? DEFAULT_TS;
  const defaults = useMemo(
    () => ({ tempo: defaultTempo, timeSignature: defaultTs }),
    [defaultTempo, defaultTs],
  );
  const timeline = useMemo(
    () => buildTimeline(song, defaults, difficultyId),
    [song, defaults, difficultyId],
  );
  const timed = useMemo(() => hasAnyBeats(song, difficultyId), [song, difficultyId]);
  const rows = useMemo(
    () =>
      buildPrompterRows(timeline, {
        barsPerRow: barsPerRow > 0 ? barsPerRow : null,
        display: (c, t) => transposeChordSymbol(c, transpose + t, preferFlats),
      }),
    [timeline, barsPerRow, transpose, preferFlats],
  );
  const lastRow = rows.length - 1;

  const refBarBeats = quarterBeatsPerBar(song.timeSignature ?? defaults.timeSignature);
  const countIn = countInBars * refBarBeats;

  // The part holding the start row — what Loop repeats (every pass of it).
  const loop = useMemo(() => {
    const r = rows[clamp(startRow, 0, Math.max(0, lastRow))];
    if (!r) return null;
    const span = timeline.sections[r.slotIndex];
    let first = -1;
    let last = -1;
    rows.forEach((x, i) => {
      if (x.slotIndex !== r.slotIndex) return;
      if (first < 0) first = i;
      last = i;
    });
    return span && first >= 0 ? { span, first, last } : null;
  }, [rows, startRow, lastRow, timeline.sections]);

  const autoLines = size.h >= TALL_STAGE ? 3 : 2;
  const nLines = linesPref > 0 ? linesPref : autoLines;
  const geo = useMemo(
    () => geometry(size.h, nLines, fontScale),
    [size.h, nLines, fontScale],
  );
  // Font for one row: the slot size, or smaller if that row wouldn't fit across.
  const rowFont = (cols: number) =>
    Math.max(8, Math.min(geo.f, (size.w - 2 * PAD_X) / (Math.max(8, cols) * charRatio)));

  // Tell the shell how far zoom can usefully go, so zoom-in stops at the limit.
  const maxScale = size.h > 0 ? geo.maxScale : null;
  useEffect(() => {
    onMaxFontScale?.(maxScale);
  }, [maxScale, onMaxFontScale]);
  useEffect(() => () => onMaxFontScale?.(null), [onMaxFontScale]);

  // ── Chord sounds (same engine + scheduling as the Highway) ──
  const chordSounds = useChordSounds();
  const storedChordCfg = settings?.chordSounds;
  const chordCfg = useMemo(() => ({ ...DEFAULT_CHORD_SOUNDS, ...storedChordCfg }), [storedChordCfg]);
  const chordEngine = useChordAudio(chordCfg, chordSounds);
  const cues = useMemo(
    () => buildChordCues(timeline, transpose, preferFlats),
    [timeline, transpose, preferFlats],
  );
  useEffect(() => () => chordEngine.stopAll(), [chordEngine]);

  // ── Riffs: notes on the same clock (unless switched off) + a tab strip under
  // the rows. The strip is always there for a song with riffs (showing the next
  // one when none is playing) so the rows above never jump when one starts.
  const playRiffs = settings?.playRiffs !== false;
  const riffCues = useMemo(() => buildRiffCues(timeline, transpose), [timeline, transpose]);
  const riffAudio = useRiffAudio(riffCues, playRiffs);
  const [riffNow, setRiffNow] = useState<RiffNow | null>(null);

  // Measure the stage and the monospace character width.
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    const m = measureRef.current;
    if (m && m.offsetWidth > 0) setCharRatio(m.offsetWidth / 100 / 20);
    return () => ro.disconnect();
  }, [timed]);

  // A new song / variant / row layout starts from the top.
  const floatRef = useRef(0);
  useEffect(() => {
    setStartRow(0);
    floatRef.current = 0;
  }, [song.id, difficultyId, barsPerRow]);
  useEffect(() => {
    if (startRow > lastRow && lastRow >= 0) setStartRow(lastRow);
  }, [startRow, lastRow]);

  // ── Frame state shared between render and the rAF loop ──
  const transportRef = useRef(transport);
  transportRef.current = transport;
  const elsRef = useRef(new Map<number, HTMLElement>());
  const renderedBaseRef = useRef(0);
  renderedBaseRef.current = base;
  const frameRef = useRef({ base: 0, p: 0 });
  const playingRef = useRef(false);
  const countingRef = useRef(false);
  const endedRef = useRef(false);
  const originRef = useRef(0);
  const firstRowRef = useRef(0);
  const currentRowRef = useRef(0);
  const chordCursorRef = useRef(-1);
  const geoRef = useRef(geo);
  geoRef.current = geo;

  const playing = transport.playing;
  const loopActive = looping && playing && loop !== null;
  const nextOf = (i: number): number | null => {
    if (loopActive && loop && i === loop.last) return loop.first;
    return i + 1 <= lastRow ? i + 1 : null;
  };
  const nextRef = useRef(nextOf);
  nextRef.current = nextOf;

  useEffect(() => {
    let raf = 0;
    let lastTs: number | null = null;

    const tick = (ts: number) => {
      const dt = lastTs === null ? 0 : (ts - lastTs) / 1000;
      lastTs = ts;
      const t = transportRef.current;
      const isPlaying = t.playing && rows.length > 0;

      if (isPlaying && !playingRef.current) {
        endedRef.current = false;
        chordCursorRef.current = -1;
        riffAudio.stop();
        const from = looping && loop ? loop.first : clamp(startRow, 0, lastRow);
        firstRowRef.current = from;
        // Start from the top of the bar the row begins in, so the downbeat
        // accent lands on beat 1 (a pickup row starts a little before its bar
        // line; that lead-in still shows the start row).
        const rowStart = looping && loop ? loop.span.startBeat : rows[from].start;
        let barStart = 0;
        for (const bar of timeline.bars) {
          if (bar.absBeat <= rowStart + 1e-6) barStart = bar.absBeat;
          else break;
        }
        originRef.current = barStart;
      }
      if (!isPlaying && playingRef.current) {
        chordEngine.stopAll();
        riffAudio.stop();
        if (!countingRef.current) {
          const next = endedRef.current ? 0 : currentRowRef.current;
          floatRef.current = endedRef.current ? floatRef.current : next;
          setStartRow(next);
        }
        countingRef.current = false;
        setCountIdx(-1);
        setLit(null);
      }
      playingRef.current = isPlaying;
      if (chordCfg.enabled) chordEngine.setContext(t.getContext());

      let rowIdx: number;
      let p = 0;

      if (isPlaying) {
        const pos = t.getPosition();
        let counting = -1;
        let beat: number;
        if (pos < countIn) {
          counting = Math.min(Math.round(countIn) - 1, Math.floor(pos));
          beat = -Infinity;
        } else {
          const elapsed = pos - countIn;
          if (looping && loop && loop.span.lengthBeats > 0) {
            beat = loop.span.startBeat + (elapsed % loop.span.lengthBeats);
          } else {
            beat = originRef.current + elapsed;
            if (beat >= timeline.totalBeats && !endedRef.current) {
              endedRef.current = true;
              if (t.playing) t.toggle();
            }
          }
        }

        if (beat === -Infinity) {
          rowIdx = firstRowRef.current;
        } else {
          rowIdx = Math.max(rowAt(rows, beat), looping && loop ? loop.first : firstRowRef.current);
          if (looping && loop) rowIdx = Math.min(rowIdx, loop.last);
          const row = rows[rowIdx];
          if (beat >= row.start - 1e-6) {
            const glide = Math.min(1, (GLIDE_S * t.tempo) / 60, (row.end - row.start) * 0.5);
            const hasNext = nextRef.current(rowIdx) !== null;
            if (hasNext && glide > 0) p = smooth(clamp((beat - (row.end - glide)) / glide, 0, 1));
            const lb = litBeat(row, beat);
            setLit((prev) =>
              lb === undefined
                ? prev === null
                  ? prev
                  : null
                : prev && prev.row === rowIdx && prev.beat === lb
                  ? prev
                  : { row: rowIdx, beat: lb },
            );
          } else {
            setLit((prev) => (prev === null ? prev : null));
          }
        }

        // Chord sounds: queue whatever falls inside a short lookahead window, so
        // each hit sits on the audio clock (same scheduling as the Highway).
        if (chordCfg.enabled) {
          const map: PlayMap = {
            countIn,
            from: originRef.current,
            totalBeats: timeline.totalBeats,
            loop:
              looping && loop
                ? { startBeat: loop.span.startBeat, lengthBeats: loop.span.lengthBeats }
                : undefined,
          };
          const until = pos + (CHORD_LOOKAHEAD_S * t.tempo) / 60;
          const fromPos = Math.max(chordCursorRef.current, pos - 0.5);
          for (const hit of chordHits(cues, map, chordCfg.mode, fromPos, until)) {
            chordEngine.play(hit.symbol, t.timeAtBeat(hit.posBeat), hit.sustain);
          }
          chordCursorRef.current = until;
        }

        if (riffCues.length) {
          if (playRiffs) {
            riffAudio.schedule(
              t,
              {
                countIn,
                from: originRef.current,
                totalBeats: timeline.totalBeats,
                loop:
                  looping && loop
                    ? { startBeat: loop.span.startBeat, lengthBeats: loop.span.lengthBeats }
                    : undefined,
              },
              pos,
            );
          }
          const songBeat = beat === -Infinity ? originRef.current - (countIn - pos) : beat;
          const rn = riffNowAt(riffCues, songBeat, Infinity);
          setRiffNow((prev) => (sameRiffNow(prev, rn) ? prev : rn));
        }

        countingRef.current = counting >= 0;
        setCountIdx((prev) => (prev === counting ? prev : counting));
        currentRowRef.current = rowIdx;
        floatRef.current = rowIdx;
      } else {
        // Stopped: ease the stack toward the chosen start row.
        const target = clamp(startRow, 0, Math.max(0, lastRow));
        let f = floatRef.current;
        if (Math.abs(target - f) > 2.5) f = target - Math.sign(target - f) * 1.5;
        f += (target - f) * (1 - Math.exp(-dt * 12));
        if (Math.abs(target - f) < 0.002) f = target;
        floatRef.current = f;
        rowIdx = Math.floor(f + 1e-9);
        p = f - rowIdx;
      }

      // Position the rendered rows. If React hasn't caught up with a one-row
      // advance yet, the old window at p + 1 looks exactly like the new one at p.
      const rb = renderedBaseRef.current;
      let shift: number | null = null;
      if (rowIdx === rb) shift = p;
      else if (nextRef.current(rb) === rowIdx) shift = 1 + p;
      if (shift !== null) {
        const g = geoRef.current;
        for (const [k, el] of elsRef.current) applyFrame(el, frameAt(g.anchors, k - shift));
      }
      frameRef.current = { base: rowIdx, p };
      if (rowIdx !== rb) setBase(rowIdx);

      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [rows, lastRow, startRow, looping, loop, countIn, timeline, cues, chordCfg.enabled, chordCfg.mode, chordEngine, riffCues, riffAudio, playRiffs]);

  // ── Stopped navigation: buttons, keys, wheel, swipe ──
  const step = (d: number) => {
    if (transportRef.current.playing) return;
    setStartRow((r) => clamp(r + d, 0, Math.max(0, lastRow)));
  };
  const stepRef = useRef(step);
  stepRef.current = step;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowDown' || e.key === 'PageDown') stepRef.current(1);
      else if (e.key === 'ArrowUp' || e.key === 'PageUp') stepRef.current(-1);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Options pop-up: closes on Escape or a press outside it.
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuTop, setMenuTop] = useState(0);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const wheelAcc = useRef(0);
  const touchY = useRef<number | null>(null);

  function persist(
    key: 'prompterBarsPerRow' | 'prompterLines' | 'prompterCountInBars',
    value: number,
    set: (n: number) => void,
  ) {
    set(value);
    const patch: Partial<AppSettings> = { [key]: value };
    void saveSettings(patch);
  }

  function jumpTo(slotIndex: number) {
    const i = rows.findIndex((r) => r.slotIndex === slotIndex);
    if (i >= 0 && !transport.playing) setStartRow(i);
  }

  if (!timed) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 px-8 text-center">
        <Rows3 size={40} className="text-ink-300 dark:text-ink-600" />
        <div>
          <p className="font-medium">This song isn’t timed yet</p>
          <p className="mt-1 text-sm text-ink-500">
            The Prompter needs beats. Tag them by playing along once.
          </p>
        </div>
        <button
          className="btn-primary"
          onClick={() =>
            navigate(`/songs/${song.id}/tag${difficultyId ? `?d=${encodeURIComponent(difficultyId)}` : ''}`)
          }
        >
          Tag beats
        </button>
      </div>
    );
  }

  // The rendered window: the base row and the rows that follow it in play order.
  const windowRows: { k: number; idx: number; key: string }[] = [];
  {
    const seen = new Map<number, number>();
    let idx: number | null = rows.length ? clamp(base, 0, lastRow) : null;
    for (let k = 0; k <= nLines && idx !== null; k++) {
      const dup = seen.get(idx) ?? 0;
      seen.set(idx, dup + 1);
      windowRows.push({ k, idx, key: `${idx}:${dup}` });
      idx = nextOf(idx);
    }
  }
  const shiftNow = frameRef.current.base === base ? frameRef.current.p : 0;
  const shownRow = clamp(playing ? base : startRow, 0, Math.max(0, lastRow));
  const beatsPerBarLabel = Math.max(1, Math.round(refBarBeats));
  const countBeat = countIdx >= 0 ? (countIdx % beatsPerBarLabel) + 1 : 0;
  const countBar = countIdx >= 0 ? Math.floor(countIdx / beatsPerBarLabel) + 1 : 0;

  /** Riffs that come in during a row (its own beats, this pass). */
  const rowRiffs = (row: { start: number; end: number }) =>
    timeline.riffs.filter((r) => r.absBeat >= row.start - 1e-6 && r.absBeat < row.end - 1e-6);

  // Stopped: preview the riff at / after the start row. Playing: the live one.
  const stripNow: RiffNow | null = playing
    ? riffNow
    : (() => {
        if (!riffCues.length) return null;
        const at = riffNowAt(riffCues, rows[clamp(startRow, 0, Math.max(0, lastRow))]?.start ?? 0, Infinity);
        const cue = at?.cue ?? riffCues[0];
        return { cue, step: -1, lit: [], inBeats: 0 };
      })();

  return (
    <div className="flex h-full flex-col bg-ink-50 dark:bg-ink-950">
      {/* Options: a button in the shell's header opens them as a pop-up, so
          they don't take a row of the stage (which matters on a phone). */}
      {headerSlot &&
        createPortal(
          <div ref={menuRef} className="relative mr-1">
            <button
              className={['btn-ghost p-2', menuOpen ? 'bg-ink-200 dark:bg-ink-800' : ''].join(' ')}
              onClick={(e) => {
                // Pinned to the screen's right edge, just under the header,
                // so it never spills off a narrow screen.
                setMenuTop(e.currentTarget.getBoundingClientRect().bottom + 8);
                setMenuOpen((v) => !v);
              }}
              aria-expanded={menuOpen}
              aria-haspopup="dialog"
              aria-label="Prompter options"
              title="Prompter options"
            >
              <Settings2 size={18} />
            </button>
            {menuOpen && (
              <div
                role="dialog"
                aria-label="Prompter options"
                style={{ top: menuTop }}
                className="fixed right-3 z-50 max-h-[70vh] w-72 max-w-[calc(100vw-1.5rem)] space-y-3 overflow-y-auto rounded-2xl border border-ink-200 bg-ink-50 p-3 text-sm shadow-lg dark:border-ink-800 dark:bg-ink-900"
              >
                <select
                  className="input h-9 w-full py-0"
                  value=""
                  disabled={playing}
                  onChange={(e) => {
                    if (e.target.value !== '') jumpTo(Number(e.target.value));
                    e.currentTarget.selectedIndex = 0;
                  }}
                  title="Jump to part"
                >
                  <option value="">Jump to…</option>
                  {timeline.sections.map((s, i) => (
                    <option key={`${s.entryId}#${i}`} value={i}>
                      {occurrenceLabel(timeline.sections, i)}
                    </option>
                  ))}
                </select>

                <div className="flex items-center justify-between gap-3">
                  <span className="text-ink-500">Start line</span>
                  <div className="flex items-center gap-0.5 rounded-xl bg-ink-100 px-1 py-0.5 dark:bg-ink-800">
                    <button
                      className="rounded-lg p-1 hover:bg-ink-200 disabled:opacity-30 dark:hover:bg-ink-700"
                      onClick={() => step(-1)}
                      disabled={playing || startRow <= 0}
                      aria-label="Previous line"
                    >
                      <ChevronUp size={16} />
                    </button>
                    <span className="min-w-[3.5rem] text-center text-xs tabular-nums text-ink-500">
                      {rows.length ? `${shownRow + 1} / ${rows.length}` : '—'}
                    </span>
                    <button
                      className="rounded-lg p-1 hover:bg-ink-200 disabled:opacity-30 dark:hover:bg-ink-700"
                      onClick={() => step(1)}
                      disabled={playing || startRow >= lastRow}
                      aria-label="Next line"
                    >
                      <ChevronDown size={16} />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className="text-ink-500">Loop</span>
                  <button
                    className={['btn-secondary px-2 py-1.5', looping ? 'ring-2 ring-accent' : ''].join(' ')}
                    onClick={() => setLooping((v) => !v)}
                    aria-pressed={looping}
                    title={loop ? `Loop ${occurrenceLabel(timeline.sections, loop.span.slotIndex)}` : 'Loop part'}
                  >
                    <Repeat size={15} />{' '}
                    {loop ? occurrenceLabel(timeline.sections, loop.span.slotIndex) : 'Part'}
                  </button>
                </div>

                <label className="flex items-center justify-between gap-3">
                  <span className="text-ink-500">Count-in</span>
                  <select
                    className="input h-8 w-auto py-0"
                    value={countInBars}
                    onChange={(e) => persist('prompterCountInBars', Number(e.target.value), setCountInBars)}
                  >
                    {COUNT_IN_BARS.map((n) => (
                      <option key={n} value={n}>
                        {n === 0 ? 'Off' : n === 1 ? '1 bar' : `${n} bars`}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex items-center justify-between gap-3">
                  <span className="text-ink-500">Bars per line</span>
                  <select
                    className="input h-8 w-auto py-0"
                    value={barsPerRow}
                    onChange={(e) => persist('prompterBarsPerRow', Number(e.target.value), setBarsPerRow)}
                    title="Bars on each line — the song's own lines, or a fixed number"
                  >
                    {BARS_PER_ROW.map((n) => (
                      <option key={n} value={n}>
                        {n === 0 ? 'Song' : n}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="flex items-center justify-between gap-3">
                  <span className="text-ink-500">Lines</span>
                  <div className="flex items-center gap-1 rounded-xl bg-ink-100 p-1 dark:bg-ink-800">
                    {LINE_COUNTS.map((n) => (
                      <button
                        key={n}
                        onClick={() => persist('prompterLines', n, setLinesPref)}
                        className={[
                          'rounded-lg px-2 py-0.5 text-xs font-medium',
                          linesPref === n ? 'bg-accent text-accent-fg' : 'hover:bg-ink-200 dark:hover:bg-ink-700',
                        ].join(' ')}
                        title={n === 0 ? `Auto (${autoLines} on this screen)` : `${n} lines`}
                      >
                        {n === 0 ? 'Auto' : n}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>,
          headerSlot,
        )}

      {/* Stage */}
      <div
        ref={stageRef}
        className="relative flex-1 touch-none overflow-hidden"
        onWheel={(e) => {
          if (playing) return;
          wheelAcc.current += e.deltaY;
          if (Math.abs(wheelAcc.current) >= 60) {
            step(Math.sign(wheelAcc.current));
            wheelAcc.current = 0;
          }
        }}
        onTouchStart={(e) => {
          touchY.current = e.touches[0]?.clientY ?? null;
        }}
        onTouchEnd={(e) => {
          const y0 = touchY.current;
          touchY.current = null;
          const y1 = e.changedTouches[0]?.clientY;
          if (y0 === null || y1 === undefined) return;
          const dy = y0 - y1;
          if (Math.abs(dy) > 40) step(dy > 0 ? 1 : -1);
        }}
      >
        <span
          ref={measureRef}
          aria-hidden
          className="pointer-events-none invisible absolute whitespace-pre font-mono"
          style={{ fontSize: 100 }}
        >
          {'0'.repeat(20)}
        </span>

        {/* Count-in, in the strip above the current line. */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-center gap-3"
          style={{ height: geo.topPad }}
        >
          {countIdx >= 0 && (
            <>
              <span className="text-xs font-semibold uppercase tracking-wide text-ink-500">
                Count-in{countInBars > 1 ? ` ${countBar}/${countInBars}` : ''}
              </span>
              {Array.from({ length: beatsPerBarLabel }, (_, i) => (
                <span
                  key={i}
                  className={[
                    'flex h-8 w-8 items-center justify-center rounded-full text-base font-bold tabular-nums transition-colors',
                    i + 1 === countBeat ? 'bg-accent text-accent-fg' : 'bg-ink-200 text-ink-500 dark:bg-ink-800',
                  ].join(' ')}
                >
                  {i + 1}
                </span>
              ))}
            </>
          )}
        </div>

        {size.w > 0 &&
          windowRows.map(({ k, idx, key }) => {
            const row = rows[idx];
            const fr = frameAt(geo.anchors, k - shiftNow);
            const font = rowFont(row.width);
            const isCurrent = k === 0;
            return (
              <div
                key={key}
                data-k={k}
                ref={(el) => {
                  if (el) elsRef.current.set(k, el);
                  else elsRef.current.delete(k);
                }}
                className={[
                  'absolute top-0 w-max will-change-transform',
                  !playing && !isCurrent ? 'cursor-pointer' : '',
                ].join(' ')}
                style={{
                  // Centred: each line sits mid-screen and scales about its
                  // own centre; chord row and lyric stay column-aligned.
                  left: '50%',
                  fontSize: font,
                  // A row shrunk to fit sits in the middle of its slot.
                  paddingTop: (geo.f - font) * LH,
                  lineHeight: LH,
                  transformOrigin: '50% 0',
                  transform: `translate3d(-50%, ${fr.y}px, 0) scale(${fr.sc})`,
                  opacity: fr.op,
                }}
                onClick={() => {
                  if (!playing && !isCurrent) setStartRow(idx);
                }}
              >
                <div className="relative">
                  {(row.label || rowRiffs(row).length > 0) && (
                    <div
                      className="absolute inset-x-0 bottom-full whitespace-nowrap text-center font-semibold uppercase tracking-wide text-accent"
                      style={{ fontSize: geo.f * 0.4, lineHeight: 1.6 }}
                    >
                      {row.label}
                      {rowRiffs(row).map((r) => (
                        <span key={r.key} className="ml-2 normal-case tracking-normal" title="A riff comes in on this line">
                          ✱ {r.riff.name}
                        </span>
                      ))}
                    </div>
                  )}
                  <PrompterLine
                    layout={row.layout}
                    litBeat={lit && lit.row === idx && isCurrent ? lit.beat : undefined}
                    onChordClick={isCurrent ? onChordClick : undefined}
                  />
                </div>
              </div>
            );
          })}
      </div>

      {stripNow && (
        <RiffNowStrip
          songId={song.id}
          now={stripNow}
          transpose={transpose + stripNow.cue.riff.transpose}
          preferFlats={preferFlats}
        />
      )}
    </div>
  );
}

/** One row: chord/beat line over the lyric, with the sounding beat lit. */
const PrompterLine = memo(function PrompterLine({
  layout,
  litBeat: lit,
  onChordClick,
}: {
  layout: BeatLineLayout;
  litBeat?: number;
  onChordClick?: ChordClick;
}) {
  return (
    <div className="font-mono">
      <div className="whitespace-pre font-semibold text-accent">
        {layout.row.map((seg, i) => {
          if (seg.kind === 'gap') return <span key={i}>{seg.text}</span>;
          if (seg.kind === 'bar')
            return (
              <span key={i} className="font-normal text-ink-400 dark:text-ink-500">
                {seg.text}
              </span>
            );
          const on = lit !== undefined && seg.beat !== undefined && Math.abs(seg.beat - lit) < 1e-6;
          if (on)
            return (
              <span
                key={i}
                className={[
                  'rounded-[0.15em] bg-accent text-accent-fg ring-[0.12em] ring-accent',
                  seg.kind === 'dot' ? 'font-normal' : '',
                ].join(' ')}
              >
                {seg.text}
              </span>
            );
          return seg.kind === 'dot' ? (
            <span key={i} className="font-normal text-ink-300 dark:text-ink-600">
              {seg.text}
            </span>
          ) : (
            <ClickableChord key={i} chord={seg.text} onClick={onChordClick} />
          );
        })}
        {layout.row.length === 0 && ' '}
      </div>
      <div className="whitespace-pre">{layout.lyric || ' '}</div>
    </div>
  );
});

registerView({
  id: 'prompter',
  name: 'Prompter',
  description: 'A few beat lines at a time, lighting each beat and rolling up to the next line on time.',
  icon: Rows3,
  capabilities: { zoom: true, transpose: true, beatClock: true },
  component: PrompterView,
});

