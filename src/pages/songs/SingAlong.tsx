// Sing-along lyric tagging, the take itself: choose parts (or one line), set a
// comfortable tempo, then after a one-bar count-in sing or speak the lyric and
// tap (Space / B / F, or the big pad) as you start each word. Each tap reads
// the metronome's clock, so timing is exact; slowing the tempo doesn't change
// the result because it's measured in beats. Taps during the count-in are
// allowed — that's a pickup. Only taps landing on the chosen capture grid
// (1/4 · 1/8 · 1/16) pin their word; the rest are passed over. The host turns the taps into lyric anchors with
// lib/singAlong.ts `applySingAlong` and the user fixes details by hand.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Mic2, X } from 'lucide-react';
import { useSettings } from '@/db/repo';
import { TempoInput } from '@/components/inputs/TempoInput';
import { BeatFlash } from '@/components/tools/BeatFlash';
import { useMetronome } from '@/components/tools/useMetronome';
import { defaultLabelForKind } from '@/lib/chordpro';
import { clampTempo } from '@/lib/metronome';
import { lyricWords, singTokens, type SingTap, type SingToken } from '@/lib/singAlong';
import { quarterBeatsPerBar } from '@/lib/timeline';
import type { Section, TimeSignature } from '@/types';

export type SingScope = { kind: 'parts' } | { kind: 'line'; sectionIndex: number; lineIndex: number };

type Phase = 'setup' | 'countin' | 'recording';

const labelOf = (s: Section) => s.label || defaultLabelForKind(s.kind);

export function SingAlong({
  sections,
  scope,
  ts,
  initialTempo,
  onApply,
  onCancel,
}: {
  sections: Section[];
  scope: SingScope;
  /** The song's time signature (drives the metronome + count-in). */
  ts: TimeSignature;
  initialTempo: number;
  /** Called with the taps so far (all words, or fewer when stopped early). */
  onApply: (taps: SingTap[], mode: 'parts' | 'line', grid: number) => void;
  onCancel: () => void;
}) {
  const settings = useSettings();
  const [phase, setPhase] = useState<Phase>('setup');
  const [tempo, setTempo] = useState(() => clampTempo(initialTempo));
  const [sound, setSound] = useState(true);
  // Capture grid as a note denominator; default eighths.
  const [grid, setGrid] = useState(8);
  const [picked, setPicked] = useState<number[]>(() =>
    sections.map((s, i) => (s.lines.some((l) => lyricWords(l.lyric).length) ? i : -1)).filter((i) => i >= 0),
  );
  const [index, setIndex] = useState(0);
  const [posBeat, setPosBeat] = useState(0);
  const taps = useRef<SingTap[]>([]);
  const barBeats = quarterBeatsPerBar(ts);

  const tokens = useMemo<SingToken[]>(
    () =>
      scope.kind === 'line'
        ? singTokens(sections, { sectionIndex: scope.sectionIndex, lineIndex: scope.lineIndex })
        : singTokens(sections, { sectionIndices: picked }),
    [sections, scope, picked],
  );

  const metro = useMetronome({
    tempo,
    beatsPerMeasure: ts.beats,
    subdivision: 1,
    soundEnabled: sound,
    sound: settings?.metronome?.sound ?? 'beep',
    accentDownbeat: settings?.metronome?.accentDownbeat ?? true,
    volume: settings?.metronome?.volume ?? 0.7,
  });

  const mode = scope.kind === 'line' ? 'line' : 'parts';
  const finish = useCallback(() => {
    metro.stop();
    onApply(taps.current, mode, grid);
  }, [metro, onApply, mode, grid]);

  const tap = useCallback(() => {
    if (phase !== 'countin' && phase !== 'recording') return;
    const token = tokens[index];
    if (!token) return;
    taps.current.push({ token, pos: metro.getPosition() - barBeats });
    if (index + 1 >= tokens.length) finish();
    else setIndex((i) => i + 1);
  }, [phase, tokens, index, metro, barBeats, finish]);

  function start() {
    if (!tokens.length) return;
    taps.current = [];
    setIndex(0);
    setPosBeat(0);
    setPhase('countin');
    metro.start();
  }

  function cancel() {
    metro.stop();
    onCancel();
  }

  // Count-in → recording, plus the live count readout.
  useEffect(() => {
    if (phase !== 'countin' && phase !== 'recording') return;
    let raf = 0;
    const loop = () => {
      const pos = metro.getPosition();
      setPosBeat(pos);
      if (phase === 'countin' && pos >= barBeats) setPhase('recording');
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase, metro, barBeats]);

  useEffect(() => {
    if (phase === 'setup') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.code === 'Space' || e.code === 'KeyB' || e.code === 'KeyF') {
        e.preventDefault();
        tap();
      } else if (e.code === 'Escape') {
        e.preventDefault();
        cancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, tap]);

  // Stop the click if the component goes away mid-take.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => metro.stop(), []);

  if (phase === 'setup') {
    const line = scope.kind === 'line' ? sections[scope.sectionIndex].lines[scope.lineIndex] : null;
    return (
      <div className="mx-auto w-full max-w-lg space-y-5 py-4">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Mic2 size={18} /> {line ? 'Sing one line' : 'Sing along'}
          </h2>
          <button className="btn-ghost" onClick={cancel}>
            <X size={16} /> Cancel
          </button>
        </div>
        <p className="text-sm text-ink-600 dark:text-ink-300">
          After a one-bar count-in, sing or speak the lyric in time and tap{' '}
          <strong>Space</strong> (or the big pad) as you start each word. Hyphenated words are
          separate taps (<em>hey-ey-ey</em> = 3). Sing a pickup during the count-in. Only words
          that land on the capture grid get pinned; quicker words in between are placed between
          them. You can fix anything afterwards.
        </p>

        {line ? (
          <p className="rounded-lg bg-ink-100 p-3 font-mono dark:bg-ink-800">{line.lyric}</p>
        ) : (
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="label">Parts</span>
              <span className="space-x-2 text-xs">
                <button className="text-accent" onClick={() => setPicked(sections.map((_, i) => i))}>
                  All
                </button>
                <button className="text-accent" onClick={() => setPicked([])}>
                  None
                </button>
              </span>
            </div>
            {sections.map((s, i) => {
              const words = s.lines.reduce((n, l) => n + lyricWords(l.lyric).length, 0);
              return (
                <label key={s.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={picked.includes(i)}
                    disabled={!words}
                    onChange={(e) =>
                      setPicked((p) => (e.target.checked ? [...p, i] : p.filter((x) => x !== i)))
                    }
                  />
                  <span className="font-medium">{labelOf(s)}</span>
                  <span className="text-ink-400">{words ? `${words} words` : 'no lyrics'}</span>
                </label>
              );
            })}
            <p className="pt-1 text-xs text-ink-500">
              Several parts are sung back to back in one take; each starts on the bar of its first
              word. Parts already sung are replaced line by line.
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="label">Tempo</span>
            <TempoInput
              value={tempo}
              onChange={(bpm) => setTempo(clampTempo(bpm))}
              buttonClassName="btn-secondary px-2 py-1"
              numberClassName="w-14 text-center text-lg font-semibold tabular-nums"
              ariaLabel="Sing-along tempo"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="label">Capture</span>
            <div className="flex gap-1">
              {[4, 8, 16].map((g) => (
                <button
                  key={g}
                  className={grid === g ? 'btn-primary px-2 py-1 text-xs' : 'btn-secondary px-2 py-1 text-xs'}
                  onClick={() => setGrid(g)}
                  title={`Pin words that land on a 1/${g} note`}
                >
                  1/{g}
                </button>
              ))}
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} />
            Click sound
          </label>
        </div>
        <p className="text-xs text-ink-500">Slower is fine — timing is stored in beats, not seconds.</p>

        <button className="btn-primary px-6 py-2 text-base" onClick={start} disabled={!tokens.length}>
          Start ({tokens.length} words)
        </button>
      </div>
    );
  }

  // ── Take ──
  const current = tokens[index];
  const section = current ? sections[current.sectionIndex] : undefined;
  const line = current && section ? section.lines[current.lineIndex] : undefined;
  const nextLine = (() => {
    for (let k = index + 1; k < tokens.length; k++) {
      const t = tokens[k];
      if (t.sectionIndex !== current?.sectionIndex || t.lineIndex !== current?.lineIndex) {
        return sections[t.sectionIndex].lines[t.lineIndex].lyric;
      }
    }
    return null;
  })();
  const counting = phase === 'countin';
  const countNum = Math.max(1, ts.beats - Math.floor(posBeat));

  return (
    <div className="flex flex-1 flex-col">
      <div className="mb-2 flex items-center justify-between text-sm text-ink-500">
        <span>
          {section ? labelOf(section) : ''} · {index + 1} / {tokens.length}
        </span>
        <span className="tabular-nums">{tempo} BPM</span>
        <span className="flex gap-1">
          <button className="btn-ghost text-sm" onClick={cancel}>
            Cancel
          </button>
          <button className="btn-secondary text-sm" onClick={finish}>
            Done
          </button>
        </span>
      </div>

      {counting && (
        <div className="mb-2 flex items-center justify-center gap-3 rounded-2xl bg-accent/10 py-2">
          <span className="text-sm uppercase tracking-wide text-ink-500">Count-in</span>
          <span className="text-4xl font-bold tabular-nums text-accent">{countNum}</span>
        </div>
      )}

      <button
        type="button"
        onPointerDown={(e) => {
          e.preventDefault();
          tap();
        }}
        className="flex flex-1 select-none flex-col items-center justify-center gap-6 rounded-3xl border-2 border-dashed border-accent/40 bg-accent/5 px-4 active:bg-accent/15"
      >
        <span className="text-sm uppercase tracking-wide text-ink-500">
          Tap, or press Space, as you start each word
        </span>
        {line && current && (
          <p className="max-w-full whitespace-pre-wrap text-center font-mono text-2xl md:text-3xl">
            {lyricWords(line.lyric).map((w, k, all) => {
              const end = k + 1 < all.length ? all[k + 1].col : line.lyric.length;
              const before = k === 0 ? line.lyric.slice(0, w.col) : '';
              const isCur = w.col === current.col;
              const done = w.col < current.col;
              return (
                <span key={w.col}>
                  {before}
                  <span
                    className={
                      isCur
                        ? 'rounded bg-accent px-0.5 text-accent-fg'
                        : done
                          ? 'text-ink-400 dark:text-ink-500'
                          : undefined
                    }
                  >
                    {line.lyric.slice(w.col, end)}
                  </span>
                </span>
              );
            })}
          </p>
        )}
        {nextLine !== null && (
          <p className="max-w-full truncate text-center font-mono text-lg text-ink-400 dark:text-ink-500">
            {nextLine}
          </p>
        )}
        <BeatFlash
          pulse={metro.pulse}
          accentColor={settings?.metronome?.flashAccentColor ?? '#22c55e'}
          beatColor={settings?.metronome?.flashBeatColor ?? '#64748b'}
        />
      </button>
    </div>
  );
}
