// The playable fretboard grid for the Fretboard tool. Purely presentational:
// it lays out strings × frets for the chosen orientation/handedness, styles each
// note (highlight colour, root border, name), and reports press/release so the
// page can play sound. Pressing shows immediately (local pressed state). A
// drill can also light notes as if pressed (`active`) and make the next note
// blink (`cue`), and a quiz can draw one chord shape (`shape`).
//
// Layout conventions (mirror-image for left-handed):
//   portrait  — strings are columns (thickest on the left for right-handed), the
//               nut is at the top, frets run downward. Like a chord diagram.
//   landscape — strings are rows (1st/thinnest string on top, like tab), the nut
//               is on the left for right-handed (right for left-handed).

import { useCallback, useRef, useState, type PointerEvent } from 'react';
import { mod12, noteName } from '@/lib/music';
import { degreeColor, degreeOf, fretMarker, noteAtFret } from '@/lib/fretboard';

/** A quiz mark on one exact pitch (every position of it). */
export type NoteMark = 'root' | 'selected' | 'correct' | 'wrong';

const MARK_COLORS: Record<Exclude<NoteMark, 'selected'>, string> = {
  root: degreeColor(0),
  correct: 'hsl(142 70% 36%)',
  wrong: 'hsl(0 72% 50%)',
};

export type FretboardProps = {
  /** Open-string MIDI notes, thickest/top string first. */
  strings: number[];
  frets: number[];
  orientation: 'portrait' | 'landscape';
  hand: 'right' | 'left';
  preferFlats: boolean;
  showNames: boolean;
  root: number | null;
  steps: number[];
  /** Highlight the board while waiting for a root tap. */
  picking: boolean;
  /** MIDI notes to show as pressed (a drill playing them) — every position of
   *  that exact pitch lights up, since any of them is a right place to play it. */
  active?: ReadonlySet<number>;
  /** Exact positions to show as pressed, `${string}:${fret}` (string index in
   *  physical order) — a riff lights the one place it's played, not every
   *  position of that pitch. */
  activePositions?: ReadonlySet<string>;
  /** Positions a piece uses, `${string}:${fret}` — shaded so they stand out,
   *  with every other position faded (a riff's practice view). */
  usedPositions?: ReadonlySet<string>;
  /** MIDI note to get ready for: blinks gently on every position of that pitch. */
  cue?: number | null;
  /** Exact positions to get ready for, `${string}:${fret}` — same blink as
   *  `cue`, but only where it's played (a riff's first notes in the count-in). */
  cuePositions?: ReadonlySet<string>;
  /** Exact-pitch marks (MIDI → mark) that override the scale colouring — the
   *  interval quiz's root, the player's pick, and the right/wrong reveal. */
  marks?: ReadonlyMap<number, NoteMark>;
  /** One chord shape to draw — a fret per string, null = string not played
   *  (marked × at the nut) — coloured by degree above `shapeRoot`. When set,
   *  only the shape's notes are lit (not every position of its notes). */
  shape?: (number | null)[] | null;
  /** Root pitch class of `shape` (its notes are coloured relative to this). */
  shapeRoot?: number | null;
  /** A press, with the exact string (physical index) and fret pressed. */
  onPress: (pointerId: number, midi: number, string: number, fret: number) => void;
  onRelease: (pointerId: number) => void;
};

/** Visual string thickness (px) — lower strings are heavier. */
function stringPx(midi: number): number {
  if (midi < 50) return 3;
  if (midi < 58) return 2;
  return 1;
}

export function Fretboard(props: FretboardProps) {
  const { strings, frets, orientation, hand, picking } = props;
  const [pressed, setPressed] = useState<Set<string>>(() => new Set());
  const pointers = useRef(new Map<number, string>());

  const press = useCallback(
    (e: PointerEvent<HTMLButtonElement>, key: string, midi: number, si: number, fret: number) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      pointers.current.set(e.pointerId, key);
      setPressed((s) => new Set(s).add(key));
      props.onPress(e.pointerId, midi, si, fret);
    },
    [props],
  );

  const release = useCallback(
    (e: PointerEvent<HTMLButtonElement>) => {
      const key = pointers.current.get(e.pointerId);
      if (key === undefined) return;
      pointers.current.delete(e.pointerId);
      setPressed((s) => {
        const next = new Set(s);
        next.delete(key);
        return next;
      });
      props.onRelease(e.pointerId);
    },
    [props],
  );

  // Physical string order → on-screen order.
  const stringIdx = strings.map((_, i) => i);
  const portrait = orientation === 'portrait';
  const lefty = hand === 'left';
  // Portrait: thickest on the left (right-handed). Landscape: thinnest on top.
  const screenStrings = portrait
    ? lefty
      ? [...stringIdx].reverse()
      : stringIdx
    : [...stringIdx].reverse();
  const screenFrets = !portrait && lefty ? [...frets].reverse() : frets;

  const cell = (si: number, fret: number) => {
    const midi = noteAtFret(strings[si], fret);
    const pc = mod12(midi);
    const mark = props.marks?.get(midi);
    const shape = props.shape ?? null;
    const degree = shape
      ? shape[si] === fret
        ? mod12(pc - (props.shapeRoot ?? pc))
        : null
      : mark
        ? null
        : degreeOf(pc, props.root, props.steps);
    const muted = !!shape && fret === 0 && shape[si] === null;
    const key = `${si}:${fret}`;
    const hasUsed = !!props.usedPositions;
    const used = hasUsed && props.usedPositions!.has(key);
    const plain = props.root === null && !props.marks && !shape && !hasUsed;
    const lit = degree !== null || (!!mark && mark !== 'selected');
    const isRoot = degree === 0 || mark === 'root' || mark === 'correct';
    const isSelected = mark === 'selected';
    const markColor = mark && mark !== 'selected' ? MARK_COLORS[mark] : null;
    const isPressed =
      pressed.has(key) || !!props.active?.has(midi) || !!props.activePositions?.has(key);
    const isCue = (props.cue === midi || !!props.cuePositions?.has(key)) && !isPressed;
    const name = noteName(pc, props.preferFlats);
    const showName = props.showNames && (plain || lit || isSelected || used);
    const open = fret === 0;
    const thick = stringPx(strings[si]);

    // Fret wire after this cell (toward the body); a thick nut after the open row.
    const wire = portrait
      ? open
        ? 'border-b-[6px] border-b-stone-200'
        : 'border-b-2 border-b-stone-400/70'
      : open
        ? lefty
          ? 'border-l-[6px] border-l-stone-200'
          : 'border-r-[6px] border-r-stone-200'
        : lefty
          ? 'border-l-2 border-l-stone-400/70'
          : 'border-r-2 border-r-stone-400/70';

    return (
      <button
        key={key}
        type="button"
        aria-label={`${name}, fret ${fret}`}
        onPointerDown={(e) => press(e, key, midi, si, fret)}
        onPointerUp={release}
        onPointerCancel={release}
        onPointerLeave={release}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          if (e.repeat) return;
          props.onPress(-1, midi, si, fret);
          setTimeout(() => props.onRelease(-1), 250);
        }}
        className={[
          'relative flex touch-manipulation select-none items-center justify-center outline-none [-webkit-touch-callout:none]',
          'focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent',
          portrait ? 'h-12' : 'h-11',
          open ? (used ? 'bg-accent/15' : '') : used ? 'bg-stone-700' : 'bg-stone-800',
          isPressed ? 'bg-stone-600' : '',
          wire,
        ].join(' ')}
      >
        {/* The string */}
        <span
          aria-hidden
          className={[
            'pointer-events-none absolute bg-stone-300',
            portrait ? 'inset-y-0 left-1/2 -translate-x-1/2' : 'inset-x-0 top-1/2 -translate-y-1/2',
          ].join(' ')}
          style={portrait ? { width: thick } : { height: thick }}
        />
        {/* The note */}
        <span
          className={[
            'relative z-[1] flex items-center justify-center rounded-full text-[11px] font-semibold leading-none transition-transform duration-75',
            lit || isSelected
              ? 'h-9 w-9 text-white shadow'
              : muted
                ? 'h-6 w-6 text-sm text-stone-300'
                : showName || used
                  ? 'h-8 w-8'
                  : 'h-3.5 w-3.5',
            isSelected ? 'bg-accent text-accent-fg ring-[3px] ring-white ring-offset-2 ring-offset-black' : '',
            // A position the piece uses: accent-tinted until it's played, then solid.
            used && !lit && !isSelected
              ? isPressed
                ? 'bg-accent text-accent-fg'
                : 'bg-accent/35 text-white ring-2 ring-accent'
              : '',
            !used && !lit && !isSelected && showName && !muted ? 'bg-stone-100 text-stone-800' : '',
            !used && !lit && !isSelected && !showName && !muted
              ? plain
                ? 'bg-stone-100/40'
                : 'bg-stone-500/30'
              : '',
            isRoot ? 'ring-[3px] ring-white ring-offset-2 ring-offset-black' : '',
            isPressed ? 'scale-125 brightness-125 shadow-[0_0_0_4px_rgba(255,255,255,0.6),0_0_14px_4px_rgba(255,255,255,0.45)]' : '',
            isCue ? 'animate-pulse outline outline-[3px] outline-offset-2 outline-amber-300' : '',
          ].join(' ')}
          style={
            markColor
              ? { backgroundColor: markColor }
              : degree !== null
                ? { backgroundColor: degreeColor(degree) }
                : undefined
          }
        >
          {muted ? '×' : showName ? name : null}
        </span>
      </button>
    );
  };

  const fretLabel = (fret: number) => {
    const marker = fretMarker(fret);
    return (
      <span
        key={`label-${fret}`}
        className={[
          'flex select-none items-center justify-center text-[11px] tabular-nums',
          marker ? 'font-bold text-ink-700 dark:text-ink-200' : 'text-ink-400',
          portrait ? 'h-12 flex-col' : 'h-6 gap-0.5',
        ].join(' ')}
      >
        {fret}
        {marker > 0 && (
          <span className="text-[8px] leading-none text-accent">{marker === 2 ? '••' : '•'}</span>
        )}
      </span>
    );
  };

  const frame = [
    'mx-auto w-max max-w-full overflow-x-auto rounded-xl p-1 transition',
    picking ? 'ring-2 ring-accent' : '',
  ].join(' ');

  if (portrait) {
    const cols = `1.75rem repeat(${strings.length}, minmax(2.5rem, 3.5rem))`;
    return (
      <div className={frame}>
        <div className="grid" style={{ gridTemplateColumns: cols }}>
          {screenFrets.map((fret) => [
            fretLabel(fret),
            ...screenStrings.map((si) => cell(si, fret)),
          ])}
        </div>
      </div>
    );
  }

  const cols = `repeat(${screenFrets.length}, minmax(2.4rem, 3.5rem))`;
  return (
    <div className={frame}>
      <div className="grid" style={{ gridTemplateColumns: cols }}>
        {screenStrings.map((si) => screenFrets.map((fret) => cell(si, fret)))}
        {screenFrets.map((fret) => fretLabel(fret))}
      </div>
    </div>
  );
}
