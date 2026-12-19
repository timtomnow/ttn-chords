// The instrument setup card shared by the Fretboard tool and the fretboard
// drills (Scales…): instrument, starting fret, frets shown, plus the three
// two-way choices (hand, flats/sharps, portrait/landscape) as segmented
// toggles. Saves into AppSettings.fretboard, so every fretboard tool uses the
// same instrument setup.

import type { ReactNode } from 'react';
import { RectangleHorizontal, RectangleVertical } from 'lucide-react';
import { FRETBOARD_INSTRUMENTS, FRET_COUNT_OPTIONS, MAX_FRET } from '@/lib/fretboard';
import type { FretboardInstrument, FretboardSettings } from '@/types';

const START_FRETS = Array.from({ length: MAX_FRET - 4 }, (_, i) => i); // 0–19

export const selectClass = 'input h-9 w-full py-0 text-sm';

export function Field({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={['block min-w-0', className].filter(Boolean).join(' ')}>
      <span className="mb-1 block text-[11px] font-medium text-ink-500 dark:text-ink-400">
        {label}
      </span>
      {children}
    </label>
  );
}

type ToggleOption<T> = { value: T; label: ReactNode; title: string };

/** A compact two-(or more-)way segmented control. */
export function Segmented<T extends string | number | boolean>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: ToggleOption<T>[];
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div className={['min-w-0', className].filter(Boolean).join(' ')}>
      <span className="mb-1 block text-[11px] font-medium text-ink-500 dark:text-ink-400">
        {label}
      </span>
      <div
        role="group"
        aria-label={label}
        className="flex h-9 rounded-lg border border-ink-300 p-0.5 dark:border-ink-700"
      >
        {options.map((o) => {
          const on = o.value === value;
          return (
            <button
              key={String(o.value)}
              type="button"
              aria-pressed={on}
              title={o.title}
              aria-label={o.title}
              onClick={() => onChange(o.value)}
              className={[
                'flex min-w-0 flex-1 items-center justify-center rounded-md px-2 text-sm font-medium transition',
                on
                  ? 'bg-accent text-accent-fg'
                  : 'text-ink-600 hover:bg-ink-100 dark:text-ink-300 dark:hover:bg-ink-800',
              ].join(' ')}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function FretboardSetup({
  cfg,
  onChange,
  hideStartFret,
}: {
  cfg: FretboardSettings;
  onChange: (patch: Partial<FretboardSettings>) => void;
  /** For tools that position the board themselves (the interval quiz moves it
   *  to each question). */
  hideStartFret?: boolean;
}) {
  return (
    <div className="card grid grid-cols-6 gap-3 p-3 sm:flex sm:flex-wrap sm:items-end">
      <Field
        label="Instrument"
        className={[
          hideStartFret ? 'col-span-4' : 'col-span-6',
          'sm:min-w-[11rem] sm:flex-1',
        ].join(' ')}
      >
        <select
          className={selectClass}
          value={cfg.instrument}
          onChange={(e) => onChange({ instrument: e.target.value as FretboardInstrument })}
        >
          {FRETBOARD_INSTRUMENTS.map((i) => (
            <option key={i.id} value={i.id}>
              {i.label}
            </option>
          ))}
        </select>
      </Field>
      {!hideStartFret && (
        <Field label="Starting fret" className="col-span-3 sm:w-24">
          <select
            className={selectClass}
            value={cfg.startFret}
            onChange={(e) => onChange({ startFret: Number(e.target.value) })}
          >
            {START_FRETS.map((f) => (
              <option key={f} value={f}>
                {f === 0 ? '0 (open)' : f}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field
        label="Frets shown"
        className={hideStartFret ? 'col-span-2 sm:w-24' : 'col-span-3 sm:w-20'}
      >
        <select
          className={selectClass}
          value={cfg.fretCount}
          onChange={(e) => onChange({ fretCount: Number(e.target.value) })}
        >
          {FRET_COUNT_OPTIONS.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </Field>
      <Segmented
        label="Hand"
        className="col-span-2 sm:w-28"
        value={cfg.hand}
        onChange={(hand) => onChange({ hand })}
        options={[
          { value: 'right', label: 'Right', title: 'Right-handed' },
          { value: 'left', label: 'Left', title: 'Left-handed' },
        ]}
      />
      <Segmented
        label="Note names"
        className="col-span-2 sm:w-24"
        value={cfg.preferFlats}
        onChange={(preferFlats) => onChange({ preferFlats })}
        options={[
          {
            value: true,
            label: <span className="text-lg leading-none">♭</span>,
            title: 'Flats (B♭)',
          },
          {
            value: false,
            label: <span className="text-lg leading-none">♯</span>,
            title: 'Sharps (A♯)',
          },
        ]}
      />
      <Segmented
        label="Display"
        className="col-span-2 sm:w-24"
        value={cfg.orientation}
        onChange={(orientation) => onChange({ orientation })}
        options={[
          {
            value: 'portrait',
            label: <RectangleVertical size={18} />,
            title: 'Portrait',
          },
          {
            value: 'landscape',
            label: <RectangleHorizontal size={18} />,
            title: 'Landscape',
          },
        ]}
      />
    </div>
  );
}
