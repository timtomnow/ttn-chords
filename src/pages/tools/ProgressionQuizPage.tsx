// Drills & Skills → Chord progressions: an ear-training quiz.
//
//   setup   — instrument (shared FretboardSetup) + quiz options: how many
//             questions, common or random progressions, how many chords, which
//             chords (I ii iii IV V vi), start on I or not, beats per chord and
//             tempo, which keys, and when to show the chord shapes.
//   quiz    — per question: "Question n" → 0.5 s → the progression plays
//             (strummed on every beat) → answer by tapping numerals into the
//             slots (replay the progression or any one chord at any time) →
//             Submit → 0.25 s → right/wrong per chord, with the chord names and
//             shapes shown → Next. End early at any time.
//   results — score (whole progressions right) and chord accuracy, with each
//             question listed.
//
// Question generation and voicings are pure (lib/progressionQuiz,
// lib/fretboardVoicing, tested); sound is FretboardSynth.playAt().

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Play, Volume2, X } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Fretboard } from '@/components/tools/Fretboard';
import { Field, FretboardSetup, Segmented, selectClass } from '@/components/tools/FretboardSetup';
import { IntervalChip } from '@/components/tools/IntervalChip';
import { TempoInput } from '@/components/inputs/TempoInput';
import { BackToTools } from './DrillsHome';
import { saveSettings, useSettings } from '@/db/repo';
import { DEFAULT_FRETBOARD, degreeColor, getFretboardInstrument, visibleFrets } from '@/lib/fretboard';
import { windowFor } from '@/lib/fretboardVoicing';
import { preferFlatsForKey } from '@/lib/music';
import { FretboardSynth } from '@/lib/fretboardAudio';
import { KEY_LABELS } from '@/lib/chords';
import { percent } from '@/lib/intervalQuiz';
import {
  BEATS_PER_CHORD,
  COMMON_LENGTHS,
  DEFAULT_PROGRESSION_QUIZ,
  NUMERALS,
  NUMERAL_INFO,
  PROGRESSION_LENGTHS,
  PROGRESSION_QUESTION_COUNTS,
  chordSymbol,
  gradeAnswer,
  keyLabel,
  makeProgressionQuiz,
  quizChords,
  quizProblem,
  toggleNumeral,
  type ProgressionQuestion,
} from '@/lib/progressionQuiz';
import type { FretboardSettings, Numeral, ProgressionQuizSettings } from '@/types';

type Screen = 'setup' | 'quiz' | 'results';
type Phase = 'intro' | 'listen' | 'answer' | 'checking' | 'reveal';
type Result = {
  q: ProgressionQuestion;
  answer: (Numeral | null)[];
  /** Per chord: right or wrong. */
  marks: boolean[];
  /** How many chords were asked (the given opening I doesn't count). */
  asked: number;
  /** How many of the asked chords were right. */
  right: number;
  correct: boolean;
};

const INTRO_MS = 500;
const CHECK_MS = 250;
/** Gap between strings in a strum (s), low string first. */
const STRUM_S = 0.018;
/** A single replayed chord rings this long (s). */
const SINGLE_S = 1.6;

export function ProgressionQuizPage() {
  const settings = useSettings();
  const fb: FretboardSettings = { ...DEFAULT_FRETBOARD, ...settings?.fretboard };
  const cfg: ProgressionQuizSettings = { ...DEFAULT_PROGRESSION_QUIZ, ...settings?.progressionQuiz };
  const saveFb = (patch: Partial<FretboardSettings>) =>
    void saveSettings({ fretboard: { ...fb, ...patch } });
  const save = (patch: Partial<ProgressionQuizSettings>) =>
    void saveSettings({ progressionQuiz: { ...cfg, ...patch } });

  const instrument = getFretboardInstrument(fb.instrument);

  const [screen, setScreen] = useState<Screen>('setup');
  const [quiz, setQuiz] = useState<ProgressionQuestion[]>([]);
  // The settings the running quiz was made with (setup can't change mid-quiz).
  const [run, setRun] = useState<ProgressionQuizSettings>(cfg);
  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState<Phase>('intro');
  const [answer, setAnswer] = useState<(Numeral | null)[]>([]);
  const [cursor, setCursor] = useState(0);
  const [results, setResults] = useState<Result[]>([]);
  const [confirmEnd, setConfirmEnd] = useState(false);
  /** The chord sounding right now (index into the progression), if any. */
  const [playing, setPlaying] = useState<number | null>(null);
  /** The chord whose shape the board shows (once shapes may be shown). */
  const [shown, setShown] = useState<number | null>(null);

  const synth = useRef<FretboardSynth | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const playTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const later = (ms: number, fn: () => void) => {
    timers.current.push(setTimeout(fn, ms));
  };
  const clearPlayback = () => {
    playTimers.current.forEach(clearTimeout);
    playTimers.current = [];
    synth.current?.stopScheduled();
    setPlaying(null);
  };
  const clearTimers = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    clearPlayback();
  };
  useEffect(
    () => () => {
      timers.current.forEach(clearTimeout);
      playTimers.current.forEach(clearTimeout);
      synth.current?.dispose();
    },
    [],
  );

  const getSynth = () => (synth.current ??= new FretboardSynth());

  // Timers call back into these, so read the live quiz/settings through refs.
  const quizRef = useRef(quiz);
  quizRef.current = quiz;
  const runRef = useRef(run);
  runRef.current = run;

  /** Strum one chord: its notes low string first, quieter the more strings. */
  const strum = (notes: number[], when: number, duration: number, accent: boolean) => {
    const s = getSynth();
    const level = (accent ? 1 : 0.6) * Math.min(1, 3.5 / Math.max(1, notes.length)) * 0.8;
    notes.forEach((m, i) => s.playAt(m, when + i * STRUM_S, duration, level));
  };

  /** Play chords of a question one after another (strummed on every beat),
   *  replacing anything still sounding. Returns how long it takes (s). */
  const playChords = (q: ProgressionQuestion, indices: number[]): number => {
    clearPlayback();
    const r = runRef.current;
    const spb = 60 / r.tempo;
    const bpc = r.beatsPerChord;
    const lead = 0.05;
    const t0 = getSynth().now() + lead;
    indices.forEach((ci, k) => {
      const notes = q.voicings[ci].notes;
      for (let b = 0; b < bpc; b++) {
        const last = k === indices.length - 1 && b === bpc - 1;
        strum(notes, t0 + (k * bpc + b) * spb, last ? spb * 1.5 : spb * 0.95, b === 0);
      }
      playTimers.current.push(
        setTimeout(() => {
          setPlaying(ci);
          setShown(ci);
        }, (lead + k * bpc * spb) * 1000),
      );
    });
    const total = lead + indices.length * bpc * spb;
    playTimers.current.push(setTimeout(() => setPlaying(null), total * 1000));
    return total;
  };

  /** Replay one chord: a single strum that rings. */
  const playOne = (q: ProgressionQuestion, ci: number) => {
    clearPlayback();
    strum(q.voicings[ci].notes, getSynth().now() + 0.03, SINGLE_S, true);
    setPlaying(ci);
    setShown(ci);
    playTimers.current.push(setTimeout(() => setPlaying(null), SINGLE_S * 1000));
  };

  const q = quiz[idx] as ProgressionQuestion | undefined;
  const given = (qq: ProgressionQuestion | undefined, r: ProgressionQuizSettings) =>
    !!qq && r.startOnTonic && qq.progression[0] === 'I';

  const startQuestion = (i: number) => {
    clearTimers();
    const qq = quizRef.current[i];
    const fixedFirst = given(qq, runRef.current);
    setIdx(i);
    setAnswer(qq.progression.map((_, j) => (j === 0 && fixedFirst ? 'I' : null)));
    setCursor(fixedFirst ? 1 : 0);
    setShown(null);
    setPhase('intro');
    setConfirmEnd(false);
    later(INTRO_MS, () => {
      setPhase('listen');
      const total = playChords(
        qq,
        qq.progression.map((_, j) => j),
      );
      later(total * 1000 + 150, () => setPhase('answer'));
    });
  };

  const chordSet = quizChords(cfg);
  const problem = quizProblem(cfg);

  if (!settings) return <p className="text-sm text-ink-500">Loading…</p>;

  function start() {
    if (problem) return;
    getSynth().now(); // wake audio from this tap (browser autoplay rules)
    const made = makeProgressionQuiz(cfg, fb.instrument);
    if (!made.length) return;
    quizRef.current = made;
    runRef.current = cfg;
    setQuiz(made);
    setRun(cfg);
    setResults([]);
    setScreen('quiz');
    startQuestion(0);
  }

  function submit() {
    if (!q || phase !== 'answer' || answer.some((a) => a === null)) return;
    const marks = gradeAnswer(q.progression, answer);
    const skip = given(q, run) ? 1 : 0;
    const asked = q.progression.length - skip;
    const right = marks.slice(skip).filter(Boolean).length;
    const result: Result = { q, answer, marks, asked, right, correct: marks.every(Boolean) };
    setPhase('checking');
    later(CHECK_MS, () => {
      setResults((r) => [...r, result]);
      setShown((s) => s ?? 0);
      setPhase('reveal');
    });
  }

  function next() {
    if (idx + 1 < quiz.length) startQuestion(idx + 1);
    else finish();
  }

  function finish() {
    clearTimers();
    setConfirmEnd(false);
    setScreen('results');
  }

  function exit() {
    clearTimers();
    setConfirmEnd(false);
    setScreen('setup');
  }

  // ───────────────────────────── setup ─────────────────────────────
  if (screen === 'setup') {
    const lengths = cfg.source === 'common' ? [0, ...COMMON_LENGTHS] : PROGRESSION_LENGTHS;
    const lengthValue = cfg.source === 'common' ? cfg.commonLength : cfg.length;
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <div>
          <BackToTools label="Drills & Skills" />
          <PageHeader
            title="Chord progressions"
            subtitle="Hear a progression, then name its chords: I, IV, V, vi…"
          />
        </div>

        <FretboardSetup cfg={fb} onChange={saveFb} hideStartFret />

        <div className="card space-y-4 p-3">
          <h2 className="text-sm font-semibold">Quiz</h2>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field label="Questions">
              <select
                className={selectClass}
                value={cfg.questions}
                onChange={(e) => save({ questions: Number(e.target.value) })}
              >
                {PROGRESSION_QUESTION_COUNTS.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </Field>
            <Segmented
              label="Progressions"
              value={cfg.source}
              onChange={(source) => save({ source })}
              options={[
                { value: 'common', label: 'Common', title: 'Well-known progressions, like I V vi IV' },
                { value: 'random', label: 'Random', title: 'Random progressions from the chords you choose' },
              ]}
            />
            <Field label="Chords per progression">
              <select
                className={selectClass}
                value={lengthValue}
                onChange={(e) =>
                  save(
                    cfg.source === 'common'
                      ? { commonLength: Number(e.target.value) }
                      : { length: Number(e.target.value) },
                  )
                }
              >
                {lengths.map((n) => (
                  <option key={n} value={n}>
                    {n === 0 ? 'Any' : n}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <div className="space-y-2">
            <span className="block text-[11px] font-medium text-ink-500 dark:text-ink-400">
              Chords to include
            </span>
            <div className="flex flex-wrap gap-1.5">
              {NUMERALS.map((n) => (
                <IntervalChip
                  key={n}
                  semitone={NUMERAL_INFO[n].step}
                  label={n}
                  title={n === 'I' ? 'One (major) — always included' : NUMERAL_INFO[n].name}
                  active={chordSet.includes(n)}
                  disabled={n === 'I'}
                  onToggle={() => save({ chords: toggleNumeral(cfg.chords, n) })}
                />
              ))}
            </div>
            <p className="text-xs text-ink-500 dark:text-ink-400">
              Upper case is a major chord, lower case a minor one.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 border-t border-ink-200 pt-3 sm:grid-cols-3 dark:border-ink-800">
            <Segmented
              label="First chord"
              value={cfg.startOnTonic}
              onChange={(startOnTonic) => save({ startOnTonic })}
              options={[
                { value: true, label: 'Always I', title: 'Start on I (given) so you hear the key' },
                { value: false, label: 'Any', title: 'Any chord can come first — name it too' },
              ]}
            />
            <Field label="Beats per chord">
              <select
                className={selectClass}
                value={cfg.beatsPerChord}
                onChange={(e) => save({ beatsPerChord: Number(e.target.value) })}
              >
                {BEATS_PER_CHORD.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </Field>
            <div className="min-w-0">
              <span className="mb-1 block text-[11px] font-medium text-ink-500 dark:text-ink-400">
                Tempo (BPM)
              </span>
              <TempoInput
                value={cfg.tempo}
                onChange={(tempo) => save({ tempo })}
                step={5}
                className="inline-flex rounded-lg border border-ink-300 px-1 dark:border-ink-700"
                numberClassName="h-9 min-w-[3rem] text-center text-base font-semibold tabular-nums"
                buttonClassName="rounded-md p-1.5 hover:bg-ink-200 dark:hover:bg-ink-700"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-3 border-t border-ink-200 pt-3 dark:border-ink-800">
            <Segmented
              label="Key"
              className="w-full max-w-xs"
              value={cfg.keyMode}
              onChange={(keyMode) => save({ keyMode })}
              options={[
                { value: 'easy', label: 'Easy keys', title: 'A random key that is easy on this instrument' },
                { value: 'all', label: 'All keys', title: 'Any of the 12 keys' },
                { value: 'fixed', label: 'Fixed', title: 'The same key every question' },
              ]}
            />
            {cfg.keyMode === 'fixed' && (
              <Field label="Key of" className="w-24">
                <select
                  className={selectClass}
                  value={cfg.fixedKey}
                  onChange={(e) => save({ fixedKey: Number(e.target.value) })}
                >
                  {KEY_LABELS.map((k, pc) => (
                    <option key={k} value={pc}>
                      {k}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Segmented
              label="Show chord shapes"
              className="w-full max-w-xs"
              value={cfg.showShapes}
              onChange={(showShapes) => save({ showShapes })}
              options={[
                { value: 'reveal', label: 'After answering', title: 'Shapes appear once you submit' },
                { value: 'always', label: 'While playing', title: 'Shapes show as each chord plays' },
              ]}
            />
          </div>

          {problem && <p className="text-xs font-medium text-red-600 dark:text-red-400">{problem}</p>}

          <div className="flex items-center justify-between gap-3 border-t border-ink-200 pt-3 dark:border-ink-800">
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="h-5 w-5 accent-accent"
                checked={fb.showNames}
                onChange={(e) => saveFb({ showNames: e.target.checked })}
              />
              Show note names on chord shapes
            </label>
            <button
              type="button"
              className="btn-primary h-11 min-w-[8rem] gap-2 text-base"
              disabled={!!problem}
              onClick={start}
            >
              <Play size={18} />
              Start quiz
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ──────────────────────────── results ────────────────────────────
  const correctCount = results.filter((r) => r.correct).length;
  if (screen === 'results') {
    const pct = percent(correctCount, results.length);
    const chordPct = percent(
      results.reduce((n, r) => n + r.right, 0),
      results.reduce((n, r) => n + r.asked, 0),
    );
    const endedEarly = results.length < quiz.length;
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <div>
          <BackToTools label="Drills & Skills" />
          <PageHeader title="Chord progressions" subtitle="Quiz results" />
        </div>
        <div className="card p-5 text-center">
          <div className="text-4xl font-bold tabular-nums">
            {correctCount} / {results.length}
          </div>
          <div className="mt-1 text-lg text-ink-600 dark:text-ink-300">
            {pct === null ? 'No questions answered' : `${pct}% of progressions right`}
          </div>
          {chordPct !== null && (
            <div className="text-sm text-ink-500 dark:text-ink-400">{chordPct}% of chords right</div>
          )}
          {endedEarly && (
            <p className="mt-2 text-xs text-ink-500 dark:text-ink-400">
              Ended early — {results.length} of {quiz.length} questions answered.
            </p>
          )}
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button type="button" className="btn-primary" onClick={start} disabled={!!problem}>
              Try again
            </button>
            <button type="button" className="btn-secondary" onClick={() => setScreen('setup')}>
              Change settings
            </button>
          </div>
        </div>
        {results.length > 0 && (
          <ol className="card divide-y divide-ink-200 dark:divide-ink-800">
            {results.map((r, i) => (
              <li key={i} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span
                  className={[
                    'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-white',
                    r.correct ? 'bg-green-600' : 'bg-red-600',
                  ].join(' ')}
                  aria-label={r.correct ? 'Correct' : 'Wrong'}
                >
                  {r.correct ? <Check size={14} /> : <X size={14} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{r.q.progression.join(' ')}</span>
                  <span className="text-ink-500 dark:text-ink-400">
                    {' '}
                    · {keyLabel(r.q.tonic)}: {r.q.progression.map((n) => chordSymbol(n, r.q.tonic)).join(' ')}
                  </span>
                  {!r.correct && (
                    <span className="block text-xs text-ink-500 dark:text-ink-400">
                      You answered: {r.answer.map((a) => a ?? '?').join(' ')}
                    </span>
                  )}
                </span>
                <span className="w-6 shrink-0 text-right tabular-nums text-ink-400">{i + 1}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    );
  }

  // ───────────────────────────── quiz ──────────────────────────────
  if (!q) return null;
  const result = phase === 'reveal' ? results[results.length - 1] : null;
  const revealed = !!result;
  const canAnswer = phase === 'answer';
  const canReplay = phase === 'answer' || phase === 'checking' || phase === 'reveal';
  const fixedFirst = given(q, run);
  const filled = answer.every((a) => a !== null);

  // What the board shows: the sounding chord's shape (or the last one picked)
  // once shapes may be shown.
  const shapesOk = run.showShapes === 'always' || revealed;
  const shapeIdx = shapesOk ? (playing ?? shown) : null;
  const voicing = shapeIdx !== null ? q.voicings[shapeIdx] : null;
  const start0 =
    windowFor(q.voicings, fb.fretCount) ?? (voicing ? windowFor([voicing], fb.fretCount) : 0) ?? 0;

  const pick = (n: Numeral) => {
    if (!canAnswer) return;
    const nextAnswer = [...answer];
    nextAnswer[cursor] = n;
    setAnswer(nextAnswer);
    // Move on to the next empty slot after this one (wrapping), if any.
    const firstEditable = fixedFirst ? 1 : 0;
    const order = [
      ...Array.from({ length: answer.length - cursor - 1 }, (_, k) => cursor + 1 + k),
      ...Array.from({ length: cursor - firstEditable }, (_, k) => firstEditable + k),
    ];
    const empty = order.find((j) => nextAnswer[j] === null);
    setCursor(empty ?? Math.min(cursor + 1, answer.length - 1));
  };

  const clear = () => {
    setAnswer(answer.map((a, j) => (j === 0 && fixedFirst ? a : null)));
    setCursor(fixedFirst ? 1 : 0);
  };

  let status: ReactNode;
  if (phase === 'intro') status = 'Get ready…';
  else if (phase === 'listen') status = 'Listen…';
  else if (phase === 'answer')
    status = filled
      ? 'Submit, or tap a slot to change it.'
      : `Which chords were they? Tap a chord for slot ${cursor + 1}.`;
  else if (phase === 'checking') status = 'Checking…';
  else if (result)
    status = result.correct ? (
      <span className="font-semibold text-green-700 dark:text-green-400">
        Correct! {q.progression.join(' ')}.
      </span>
    ) : (
      <span>
        <span className="font-semibold text-red-700 dark:text-red-400">Not quite.</span> It was{' '}
        <b>{q.progression.join(' ')}</b>; you answered {result.answer.map((a) => a ?? '?').join(' ')}.
      </span>
    );

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {/* Progress + end */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-medium uppercase tracking-wide text-ink-500 dark:text-ink-400">
            Chord progressions · Key of {keyLabel(q.tonic)}
          </div>
          <h1 className="text-2xl font-semibold tabular-nums">
            Question {idx + 1}
            <span className="text-base font-normal text-ink-500 dark:text-ink-400"> of {quiz.length}</span>
          </h1>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm tabular-nums text-ink-600 dark:text-ink-300">{correctCount} correct</span>
          <button type="button" className="btn-secondary h-9" onClick={() => setConfirmEnd(true)}>
            End quiz
          </button>
        </div>
      </div>

      {confirmEnd && (
        <div className="card flex flex-wrap items-center gap-2 border-accent p-3" role="alertdialog" aria-label="End the quiz?">
          <p className="w-full text-sm sm:w-auto sm:flex-1">
            End the quiz now? You've answered {results.length} of {quiz.length}.
          </p>
          <button type="button" className="btn-primary h-9" onClick={finish}>
            See my score
          </button>
          <button type="button" className="btn-secondary h-9" onClick={exit}>
            Exit without score
          </button>
          <button type="button" className="btn-ghost h-9" onClick={() => setConfirmEnd(false)}>
            Keep going
          </button>
        </div>
      )}

      <p className="min-h-[2.5rem] px-1 text-sm" role="status">
        {status}
      </p>

      {/* Answer slots */}
      <div className="card space-y-3 p-3">
        <div className="flex flex-wrap gap-2">
          {q.progression.map((correctN, j) => {
            const a = answer[j];
            const locked = j === 0 && fixedFirst;
            const mark = result ? result.marks[j] : null;
            const isCursor = canAnswer && !locked && j === cursor;
            const isPlaying = playing === j;
            return (
              <div key={j} className="flex flex-col items-center gap-1">
                <button
                  type="button"
                  disabled={!canAnswer || locked}
                  onClick={() => setCursor(j)}
                  aria-label={`Chord ${j + 1}${a ? `: ${a}` : ', empty'}${locked ? ' (given)' : ''}`}
                  className={[
                    'flex h-14 w-14 items-center justify-center rounded-xl border-2 text-lg font-semibold transition disabled:cursor-default',
                    mark === true
                      ? 'border-green-600 bg-green-600 text-white'
                      : mark === false
                        ? 'border-red-600 bg-red-600 text-white'
                        : a
                          ? 'border-transparent text-white'
                          : 'border-dashed border-ink-300 text-ink-400 dark:border-ink-700',
                    locked && mark === null ? 'opacity-70' : '',
                    isCursor ? 'ring-2 ring-accent ring-offset-2 ring-offset-white dark:ring-offset-ink-900' : '',
                    isPlaying ? 'scale-110' : '',
                  ].join(' ')}
                  style={a && mark === null ? { backgroundColor: degreeColor(NUMERAL_INFO[a].step) } : undefined}
                >
                  {a ?? j + 1}
                </button>
                {revealed && (
                  <span className="text-center text-xs leading-tight">
                    {mark === false && <span className="block font-semibold">{correctN}</span>}
                    <span className="text-ink-500 dark:text-ink-400">{chordSymbol(correctN, q.tonic)}</span>
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {/* Numeral buttons */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-ink-200 pt-3 dark:border-ink-800">
          {quizChords(run).map((n) => (
            <button
              key={n}
              type="button"
              title={NUMERAL_INFO[n].name}
              disabled={!canAnswer}
              onClick={() => pick(n)}
              className="h-11 min-w-[3.25rem] rounded-full px-3 text-base font-semibold text-white shadow transition enabled:hover:brightness-110 enabled:active:scale-95 disabled:opacity-40"
              style={{ backgroundColor: degreeColor(NUMERAL_INFO[n].step) }}
            >
              {n}
            </button>
          ))}
          <button
            type="button"
            className="btn-ghost ml-auto h-9 text-sm"
            disabled={!canAnswer || answer.every((a, j) => a === null || (j === 0 && fixedFirst))}
            onClick={clear}
          >
            Clear
          </button>
        </div>

        {/* Replay */}
        <div className="flex flex-wrap items-center gap-2 border-t border-ink-200 pt-3 dark:border-ink-800">
          <button
            type="button"
            className="btn-secondary h-9 gap-1.5"
            disabled={!canReplay}
            onClick={() =>
              playChords(
                q,
                q.progression.map((_, j) => j),
              )
            }
          >
            <Volume2 size={16} />
            Play again
          </button>
          <span className="ml-1 text-[11px] font-medium text-ink-500 dark:text-ink-400">Chord</span>
          {q.progression.map((n, j) => (
            <button
              key={j}
              type="button"
              className={[
                'btn-secondary h-9 min-w-[2.5rem] px-2 tabular-nums',
                playing === j ? 'ring-2 ring-accent' : '',
              ].join(' ')}
              disabled={!canReplay}
              title={`Play chord ${j + 1}`}
              onClick={() => playOne(q, j)}
            >
              {revealed ? n : j + 1}
            </button>
          ))}
        </div>

        <div className="flex justify-end border-t border-ink-200 pt-3 dark:border-ink-800">
          {phase === 'reveal' ? (
            <button type="button" className="btn-primary h-11 min-w-[8rem] text-base" onClick={next}>
              {idx + 1 < quiz.length ? 'Next' : 'See results'}
            </button>
          ) : (
            <button
              type="button"
              className="btn-primary h-11 min-w-[8rem] text-base"
              disabled={!canAnswer || !filled}
              onClick={submit}
            >
              Submit
            </button>
          )}
        </div>
      </div>

      {/* The chord shape */}
      <div className="space-y-1">
        <p className="px-1 text-center text-xs text-ink-500 dark:text-ink-400">
          {voicing && shapeIdx !== null
            ? revealed
              ? `Chord ${shapeIdx + 1}: ${chordSymbol(q.progression[shapeIdx], q.tonic)} (${q.progression[shapeIdx]})`
              : `Chord ${shapeIdx + 1}`
            : run.showShapes === 'reveal' && !revealed
              ? 'Chord shapes appear here after you answer.'
              : '\u00a0'}
        </p>
        <Fretboard
          strings={instrument.strings}
          frets={visibleFrets(start0, fb.fretCount)}
          orientation={fb.orientation}
          hand={fb.hand}
          preferFlats={preferFlatsForKey(keyLabel(q.tonic))}
          showNames={fb.showNames}
          root={null}
          steps={[]}
          picking={false}
          marks={EMPTY_MARKS}
          shape={voicing?.frets ?? null}
          shapeRoot={voicing?.rootPc ?? null}
          onPress={(id, midi) => {
            // Playable once the answer is in (before that a note could give it away).
            if (revealed) getSynth().noteOn(id, midi);
          }}
          onRelease={(id) => synth.current?.noteOff(id)}
        />
      </div>
    </div>
  );
}

const EMPTY_MARKS = new Map();
