// Drills & Skills → Interval training: an ear-training quiz.
//
//   setup   — instrument (shared FretboardSetup) + quiz options: how many
//             questions, which intervals above/below the root, root shown or
//             not, answer on the fretboard or from a list, random root (within a
//             fret range) or a fixed one.
//   quiz    — per question: "Question n" → 0.5 s → root (1 s) → interval (1 s)
//             → answer (replay Root / Interval / Both any time) → Submit →
//             0.25 s → right/wrong with the correct answer shown → Next.
//             Tapping the fretboard to answer is SILENT (a tone would give the
//             answer away). End early at any time.
//   results — score and percentage, with each question listed.
//
// Question generation is pure (lib/intervalQuiz, tested); sound is
// FretboardSynth.playAt() on its own clock.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, Play, X } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Fretboard, type NoteMark } from '@/components/tools/Fretboard';
import {
  Field,
  FretboardSetup,
  Segmented,
  selectClass,
} from '@/components/tools/FretboardSetup';
import { IntervalChip, type ChipState } from '@/components/tools/IntervalChip';
import { BackToTools } from './DrillsHome';
import { saveSettings, useSettings } from '@/db/repo';
import {
  DEFAULT_FRETBOARD,
  MAX_FRET,
  getFretboardInstrument,
  visibleFrets,
} from '@/lib/fretboard';
import { FretboardSynth } from '@/lib/fretboardAudio';
import {
  DEFAULT_INTERVAL_QUIZ,
  QUESTION_COUNTS,
  QUIZ_ALTERED_INTERVALS,
  QUIZ_MAIN_INTERVALS,
  intervalLabel,
  intervalName,
  makeQuiz,
  noteWithOctave,
  percent,
  quizIntervals,
  toggleQuizInterval,
  type QuizQuestion,
} from '@/lib/intervalQuiz';
import type { FretboardSettings, IntervalQuizSettings } from '@/types';

type Screen = 'setup' | 'quiz' | 'results';
type Phase = 'intro' | 'listen' | 'answer' | 'checking' | 'reveal';
type Result = {
  q: QuizQuestion;
  /** Signed interval (list mode) or MIDI note (fretboard mode); null = none. */
  given: number | null;
  /** The interval the player's answer amounts to. */
  givenInterval: number | null;
  correct: boolean;
};

const INTRO_MS = 500;
const TONE_S = 1;
const CHECK_MS = 250;

const ALL_FRETS = Array.from({ length: MAX_FRET + 1 }, (_, i) => i);

export function IntervalQuizPage() {
  const settings = useSettings();
  const fb: FretboardSettings = { ...DEFAULT_FRETBOARD, ...settings?.fretboard };
  const cfg: IntervalQuizSettings = { ...DEFAULT_INTERVAL_QUIZ, ...settings?.intervalQuiz };
  const saveFb = (patch: Partial<FretboardSettings>) =>
    void saveSettings({ fretboard: { ...fb, ...patch } });
  const save = (patch: Partial<IntervalQuizSettings>) =>
    void saveSettings({ intervalQuiz: { ...cfg, ...patch } });

  const instrument = getFretboardInstrument(fb.instrument);

  const [screen, setScreen] = useState<Screen>('setup');
  const [quiz, setQuiz] = useState<QuizQuestion[]>([]);
  // The settings the running quiz was made with (setup can't change mid-quiz).
  const [run, setRun] = useState<IntervalQuizSettings>(cfg);
  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState<Phase>('intro');
  const [choice, setChoice] = useState<number | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const [confirmEnd, setConfirmEnd] = useState(false);

  const synth = useRef<FretboardSynth | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const later = (ms: number, fn: () => void) => {
    timers.current.push(setTimeout(fn, ms));
  };
  const clearTimers = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };
  useEffect(
    () => () => {
      clearTimers();
      synth.current?.dispose();
    },
    [],
  );

  const getSynth = () => (synth.current ??= new FretboardSynth());

  /** Play notes one after another, TONE_S each, replacing anything still queued. */
  /** Play notes together (a harmony), replacing anything still queued. */
  const playTogether = useCallback((notes: number[]) => {
    const s = (synth.current ??= new FretboardSynth());
    s.stopScheduled();
    const t = s.now() + 0.03;
    notes.forEach((m) => s.playAt(m, t, TONE_S * 1.5));
  }, []);

  const playSeq = useCallback((notes: number[]) => {
    const s = (synth.current ??= new FretboardSynth());
    s.stopScheduled();
    const t = s.now() + 0.03;
    notes.forEach((m, i) => s.playAt(m, t + i * TONE_S, TONE_S - 0.1));
  }, []);

  const q = quiz[idx] as QuizQuestion | undefined;

  const startQuestion = (i: number) => {
    clearTimers();
    synth.current?.stopScheduled();
    setIdx(i);
    setChoice(null);
    setPhase('intro');
    setConfirmEnd(false);
    later(INTRO_MS, () => {
      setPhase('listen');
      const qq = quizRef.current[i];
      playSeq([qq.root, qq.target]);
      later(TONE_S * 2 * 1000, () => setPhase('answer'));
    });
  };
  // startQuestion runs from timers, so read the current quiz through a ref.
  const quizRef = useRef(quiz);
  quizRef.current = quiz;

  const intervals = quizIntervals(cfg);
  const fixedOptions = useMemo(() => {
    const lo = Math.min(...instrument.strings);
    const hi = Math.max(...instrument.strings) + 12;
    return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  }, [instrument]);
  const fixedOk = cfg.rootMode === 'random' || (cfg.fixedRoot !== null && fixedOptions.includes(cfg.fixedRoot));
  const canStart = intervals.length > 0 && fixedOk;

  if (!settings) return <p className="text-sm text-ink-500">Loading…</p>;

  function start() {
    if (!canStart) return;
    getSynth().now(); // wake audio from this tap (browser autoplay rules)
    const made = makeQuiz(cfg, { strings: instrument.strings, fretCount: fb.fretCount });
    if (!made.length) return;
    quizRef.current = made;
    setQuiz(made);
    setRun(cfg);
    setResults([]);
    setScreen('quiz');
    startQuestion(0);
  }

  function submit() {
    if (!q || choice === null || phase !== 'answer') return;
    const givenInterval = run.answerMode === 'list' ? choice : choice - q.root;
    const correct = run.answerMode === 'list' ? choice === q.interval : choice === q.target;
    setPhase('checking');
    later(CHECK_MS, () => {
      setResults((r) => [...r, { q, given: choice, givenInterval, correct }]);
      setPhase('reveal');
    });
  }

  function next() {
    if (idx + 1 < quiz.length) startQuestion(idx + 1);
    else finish();
  }

  function finish() {
    clearTimers();
    synth.current?.stopScheduled();
    setConfirmEnd(false);
    setScreen('results');
  }

  function exit() {
    clearTimers();
    synth.current?.stopScheduled();
    setConfirmEnd(false);
    setScreen('setup');
  }

  // ───────────────────────────── setup ─────────────────────────────
  if (screen === 'setup') {
    const toggleAbove = (s: number) => save({ above: toggleQuizInterval(cfg.above, s) });
    const toggleBelow = (s: number) => save({ below: toggleQuizInterval(cfg.below, s) });
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <div>
          <BackToTools label="Drills & Skills" />
          <PageHeader
            title="Interval training"
            subtitle="Hear a root and a second note, then name the interval."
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
                {QUESTION_COUNTS.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </Field>
            <Segmented
              label="Answer with"
              value={cfg.answerMode}
              onChange={(answerMode) => save({ answerMode })}
              options={[
                { value: 'list', label: 'List', title: 'Pick the interval from a list' },
                { value: 'fretboard', label: 'Fretboard', title: 'Tap the note on the fretboard' },
              ]}
            />
            <Segmented
              label="Show the root"
              value={cfg.showRoot}
              onChange={(showRoot) => save({ showRoot })}
              options={[
                { value: true, label: 'Show', title: 'Mark the root on the fretboard' },
                { value: false, label: 'Hide', title: 'Ears only — the root is not marked' },
              ]}
            />
          </div>

          <IntervalPicker
            title="Intervals above the root"
            selected={cfg.above}
            onToggle={toggleAbove}
          />
          <IntervalPicker
            title="Intervals below the root"
            selected={cfg.below}
            onToggle={toggleBelow}
          />
          {intervals.length === 0 && (
            <p className="text-xs font-medium text-red-600 dark:text-red-400">
              Choose at least one interval.
            </p>
          )}

          <div className="space-y-2 border-t border-ink-200 pt-3 dark:border-ink-800">
            <Segmented
              label="Root note"
              className="max-w-xs"
              value={cfg.rootMode}
              onChange={(rootMode) =>
                save({
                  rootMode,
                  // Seed a sensible fixed root (the first C in range).
                  fixedRoot:
                    rootMode === 'fixed' && (cfg.fixedRoot === null || !fixedOptions.includes(cfg.fixedRoot))
                      ? (fixedOptions.find((m) => m % 12 === 0) ?? fixedOptions[0])
                      : cfg.fixedRoot,
                })
              }
              options={[
                { value: 'random', label: 'Random', title: 'A random root each question' },
                { value: 'fixed', label: 'Fixed', title: 'The same root every question' },
              ]}
            />
            {cfg.rootMode === 'random' ? (
              <div className="flex flex-wrap items-end gap-2">
                <Field label="From fret" className="w-24">
                  <select
                    className={selectClass}
                    value={cfg.fretMin}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      save({ fretMin: v, fretMax: Math.max(v, cfg.fretMax) });
                    }}
                  >
                    {ALL_FRETS.map((f) => (
                      <option key={f} value={f}>
                        {f === 0 ? '0 (open)' : f}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="To fret" className="w-24">
                  <select
                    className={selectClass}
                    value={cfg.fretMax}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      save({ fretMax: v, fretMin: Math.min(v, cfg.fretMin) });
                    }}
                  >
                    {ALL_FRETS.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </Field>
                <button
                  type="button"
                  className="btn-ghost h-9 text-sm"
                  onClick={() => save({ fretMin: 0, fretMax: MAX_FRET })}
                >
                  Whole neck
                </button>
                <p className="w-full text-xs text-ink-500 dark:text-ink-400">
                  Roots come from these frets on any string. Each question, the fretboard
                  moves to show both the root and the answer.
                </p>
              </div>
            ) : (
              <Field label="Fixed root" className="max-w-[10rem]">
                <select
                  className={selectClass}
                  value={fixedOk && cfg.fixedRoot !== null ? cfg.fixedRoot : ''}
                  onChange={(e) => save({ fixedRoot: Number(e.target.value) })}
                >
                  {!fixedOk && <option value="">Choose…</option>}
                  {fixedOptions.map((m) => (
                    <option key={m} value={m}>
                      {noteWithOctave(m, fb.preferFlats)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-ink-200 pt-3 dark:border-ink-800">
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="h-5 w-5 accent-accent"
                checked={fb.showNames}
                onChange={(e) => saveFb({ showNames: e.target.checked })}
              />
              Show note names on marked notes
            </label>
            <button
              type="button"
              className="btn-primary h-11 min-w-[8rem] gap-2 text-base"
              disabled={!canStart}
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
    const endedEarly = results.length < quiz.length;
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <div>
          <BackToTools label="Drills & Skills" />
          <PageHeader title="Interval training" subtitle="Quiz results" />
        </div>
        <div className="card p-5 text-center">
          <div className="text-4xl font-bold tabular-nums">
            {correctCount} / {results.length}
          </div>
          <div className="mt-1 text-lg text-ink-600 dark:text-ink-300">
            {pct === null ? 'No questions answered' : `${pct}% correct`}
          </div>
          {endedEarly && (
            <p className="mt-2 text-xs text-ink-500 dark:text-ink-400">
              Ended early — {results.length} of {quiz.length} questions answered.
            </p>
          )}
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button type="button" className="btn-primary" onClick={start} disabled={!canStart}>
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
                  <span className="font-medium">{intervalName(r.q.interval)}</span>
                  <span className="text-ink-500 dark:text-ink-400">
                    {' '}
                    · {noteWithOctave(r.q.root, fb.preferFlats)} →{' '}
                    {noteWithOctave(r.q.target, fb.preferFlats)}
                  </span>
                  {!r.correct && r.givenInterval !== null && (
                    <span className="block text-xs text-ink-500 dark:text-ink-400">
                      You answered: {answerText(r, run, fb.preferFlats)}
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

  // Fretboard marks for this moment of the question.
  const marks = new Map<number, NoteMark>();
  if (run.showRoot || revealed) marks.set(q.root, 'root');
  if (revealed) {
    if (run.answerMode === 'fretboard' && result.given !== null && !result.correct) {
      marks.set(result.given, 'wrong');
    }
    marks.set(q.target, 'correct');
  } else if (run.answerMode === 'fretboard' && choice !== null) {
    marks.set(choice, 'selected');
  }

  const onPress = (_pointer: number, midi: number) => {
    // Deliberately silent — hearing your pick would give the answer away.
    if (run.answerMode === 'fretboard' && canAnswer) setChoice(midi);
  };

  const chipState = (signed: number): ChipState | undefined => {
    if (!revealed) return undefined;
    if (signed === q.interval) return 'correct';
    if (result.given === signed && !result.correct) return 'wrong';
    return undefined;
  };
  const above = quizIntervals({ above: run.above, below: [] });
  const below = quizIntervals({ above: [], below: run.below });

  let status: ReactNode;
  if (phase === 'intro') status = 'Get ready…';
  else if (phase === 'listen') status = 'Listen…';
  else if (phase === 'answer')
    status =
      run.answerMode === 'fretboard'
        ? choice === null
          ? 'Tap the second note on the fretboard, then Submit.'
          : `Your answer: ${noteWithOctave(choice, fb.preferFlats)}. Submit, or tap another note.`
        : choice === null
          ? 'Which interval was that? Pick one, then Submit.'
          : `Your answer: ${intervalName(choice)}. Submit, or pick another.`;
  else if (phase === 'checking') status = 'Checking…';
  else if (result)
    status = result.correct ? (
      <span className="font-semibold text-green-700 dark:text-green-400">
        Correct! {intervalName(q.interval)}.
      </span>
    ) : (
      <span>
        <span className="font-semibold text-red-700 dark:text-red-400">Not quite.</span> It was{' '}
        <b>{intervalName(q.interval)}</b> ({noteWithOctave(q.root, fb.preferFlats)} →{' '}
        {noteWithOctave(q.target, fb.preferFlats)})
        {result.givenInterval !== null && <>; you answered {answerText(result, run, fb.preferFlats)}</>}.
      </span>
    );

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {/* Progress + end */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-medium uppercase tracking-wide text-ink-500 dark:text-ink-400">
            Interval training
          </div>
          <h1 className="text-2xl font-semibold tabular-nums">
            Question {idx + 1}
            <span className="text-base font-normal text-ink-500 dark:text-ink-400"> of {quiz.length}</span>
          </h1>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm tabular-nums text-ink-600 dark:text-ink-300">
            {correctCount} correct
          </span>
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

      <Fretboard
        strings={instrument.strings}
        frets={visibleFrets(q.start, fb.fretCount)}
        orientation={fb.orientation}
        hand={fb.hand}
        preferFlats={fb.preferFlats}
        showNames={fb.showNames}
        root={null}
        steps={[]}
        picking={run.answerMode === 'fretboard' && canAnswer}
        marks={marks}
        onPress={onPress}
        onRelease={() => {}}
      />

      <div className="card space-y-3 p-3">
        {/* Replay */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-medium text-ink-500 dark:text-ink-400">Play again</span>
          <button type="button" className="btn-secondary h-9" disabled={!canReplay} onClick={() => playSeq([q.root])}>
            Root
          </button>
          <button type="button" className="btn-secondary h-9" disabled={!canReplay} onClick={() => playSeq([q.target])}>
            Interval
          </button>
          <button
            type="button"
            className="btn-secondary h-9"
            disabled={!canReplay}
            onClick={() => playTogether([q.root, q.target])}
          >
            Both
          </button>
        </div>

        {/* List answers */}
        {run.answerMode === 'list' && (
          <div className="space-y-2 border-t border-ink-200 pt-3 dark:border-ink-800">
            {[
              { label: 'Above the root', list: above },
              { label: 'Below the root', list: below },
            ]
              .filter((row) => row.list.length)
              .map((row) => (
                <div key={row.label} className="space-y-1.5">
                  <span className="block text-[11px] font-medium text-ink-500 dark:text-ink-400">
                    {row.label}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {row.list.map((signed) => (
                      <IntervalChip
                        key={signed}
                        semitone={Math.abs(signed)}
                        label={`${signed < 0 ? '↓' : '↑'}${intervalLabel(signed)}`}
                        title={intervalName(signed)}
                        active={choice === signed}
                        selectRing
                        state={chipState(signed)}
                        disabled={!canAnswer}
                        onToggle={() => setChoice(signed)}
                      />
                    ))}
                  </div>
                </div>
              ))}
          </div>
        )}

        <div className="flex justify-end border-t border-ink-200 pt-3 dark:border-ink-800">
          {phase === 'reveal' ? (
            <button type="button" className="btn-primary h-11 min-w-[8rem] text-base" onClick={next}>
              {idx + 1 < quiz.length ? 'Next' : 'See results'}
            </button>
          ) : (
            <button
              type="button"
              className="btn-primary h-11 min-w-[8rem] text-base"
              disabled={!canAnswer || choice === null}
              onClick={submit}
            >
              Submit
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** How to describe the player's (wrong) answer. */
function answerText(r: Result, run: IntervalQuizSettings, preferFlats: boolean): string {
  if (r.givenInterval === null) return '';
  if (run.answerMode === 'fretboard' && r.given !== null) {
    return `${noteWithOctave(r.given, preferFlats)} (${intervalName(r.givenInterval).toLowerCase()})`;
  }
  return intervalName(r.givenInterval).toLowerCase();
}

function IntervalPicker({
  title,
  selected,
  onToggle,
}: {
  title: string;
  selected: number[];
  onToggle: (semitone: number) => void;
}) {
  return (
    <div className="space-y-2">
      <span className="block text-[11px] font-medium text-ink-500 dark:text-ink-400">{title}</span>
      <div className="flex flex-wrap gap-1.5">
        {QUIZ_MAIN_INTERVALS.map((s) => (
          <IntervalChip
            key={s}
            semitone={s}
            title={intervalName(s).replace(' above', '')}
            active={selected.includes(s)}
            onToggle={() => onToggle(s)}
          />
        ))}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {QUIZ_ALTERED_INTERVALS.map((s) => (
          <IntervalChip
            key={s}
            semitone={s}
            small
            title={intervalName(s).replace(' above', '')}
            active={selected.includes(s)}
            onToggle={() => onToggle(s)}
          />
        ))}
      </div>
    </div>
  );
}
