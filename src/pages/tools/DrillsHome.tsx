// Tools → Drills & Skills: the menu of guided practice exercises. Each drill
// plays along on the shared fretboard (see FretboardSetup / Fretboard).

import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Ear, Guitar, ListMusic, TrendingUp } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';

const DRILLS = [
  {
    to: 'scales',
    icon: TrendingUp,
    title: 'Scales',
    desc: 'Play a scale up and down with a metronome and count-in, then move through the keys.',
  },
  {
    to: 'intervals',
    icon: Ear,
    title: 'Interval training',
    desc: 'An ear-training quiz: hear two notes and name the interval, or find it on the neck.',
  },
  {
    to: 'progressions',
    icon: ListMusic,
    title: 'Chord progressions',
    desc: 'An ear-training quiz: hear a progression and name its chords, like I V vi IV.',
  },
  {
    to: 'riffs',
    icon: Guitar,
    title: 'Riffs',
    desc: 'Write short tabs — hammer-ons, slides, bends and all — then practise them as tab and on the fretboard.',
  },
];

export function BackToTools({ to = '..', label = 'Tools' }: { to?: string; label?: string }) {
  return (
    <Link
      to={to}
      relative="path"
      className="mb-2 inline-flex items-center gap-1 text-sm text-ink-500 hover:text-accent dark:text-ink-400"
    >
      <ChevronLeft size={16} />
      {label}
    </Link>
  );
}

export function DrillsHome() {
  return (
    <div className="mx-auto max-w-xl">
      <BackToTools />
      <PageHeader title="Drills & Skills" subtitle="Practice exercises that play along with you." />
      <div className="space-y-3">
        {DRILLS.map(({ to, icon: Icon, title, desc }) => (
          <Link
            key={to}
            to={to}
            className="card flex items-center gap-4 p-4 transition hover:border-accent"
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent">
              <Icon size={22} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{title}</span>
              <span className="block text-sm text-ink-500 dark:text-ink-400">{desc}</span>
            </span>
            <ChevronRight size={18} className="shrink-0 text-ink-400" />
          </Link>
        ))}
      </div>
    </div>
  );
}
