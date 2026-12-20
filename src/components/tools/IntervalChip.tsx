// A round interval button ("3", "b7", "8"…) coloured by degree when chosen.
// Used by the Fretboard tool's interval picker and the Interval training quiz
// (both its settings menu and its answer list), and the Chord progressions
// quiz's chord picker (labelled with numerals, coloured by the chord's root).

import { degreeColor } from '@/lib/fretboard';
import { intervalLabel } from '@/lib/intervalQuiz';

export type ChipState = 'correct' | 'wrong';

export function IntervalChip({
  semitone,
  active,
  small,
  disabled,
  state,
  label,
  title,
  selectRing,
  onToggle,
}: {
  /** 1–12 semitones (12 = octave). */
  semitone: number;
  active: boolean;
  small?: boolean;
  disabled?: boolean;
  /** Quiz reveal: green for the right answer, red for a wrong pick. */
  state?: ChipState;
  label?: string;
  title?: string;
  /** Ring the chosen chip (single-select answers). */
  selectRing?: boolean;
  onToggle: () => void;
}) {
  const bg =
    state === 'correct'
      ? 'hsl(142 70% 36%)'
      : state === 'wrong'
        ? 'hsl(0 72% 50%)'
        : active
          ? degreeColor(semitone)
          : undefined;
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      title={title}
      onClick={onToggle}
      className={[
        'rounded-full border font-semibold tabular-nums transition disabled:cursor-default',
        small ? 'h-8 min-w-[2.5rem] px-2 text-xs' : 'h-9 min-w-[2.75rem] px-3 text-sm',
        bg
          ? 'border-transparent text-white'
          : 'border-ink-300 text-ink-700 enabled:hover:border-accent dark:border-ink-700 dark:text-ink-200',
        state ? 'ring-2 ring-offset-2 ring-ink-900 ring-offset-white dark:ring-white dark:ring-offset-ink-900' : '',
        selectRing && active && !state ? 'ring-2 ring-accent ring-offset-2 ring-offset-white dark:ring-offset-ink-900' : '',
      ].join(' ')}
      style={bg ? { backgroundColor: bg } : undefined}
    >
      {label ?? intervalLabel(semitone)}
    </button>
  );
}
