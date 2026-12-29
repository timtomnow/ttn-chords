// Riffs in the song editor.
//  * SongRiffsCard — the song's own riffs (`Song.riffs`): copy one in from "My
//    riffs", write a new one, edit, save back to the library, remove.
//  * PartRiffs — inside a part: drop a song riff in at a bar + beat
//    (`Section.riffs`). It then plays every time the part plays, and the
//    reading views mark it with ✱.

import { useState } from 'react';
import { Library, Pencil, Play, Plus, Save, Trash2, Users } from 'lucide-react';
import { TabView } from '@/components/riffs/TabView';
import { saveRiffToLibrary, useRiffs, useSharedRiffs } from '@/db/repo';
import { getFretboardInstrument } from '@/lib/fretboard';
import { newId } from '@/lib/id';
import { copyRiff, reduceBeats, riffLength } from '@/lib/riff';
import type { Beats, Riff, RiffPlacement } from '@/types';

export function SongRiffsCard({
  riffs,
  onChange,
  onEdit,
  onCreate,
  onPractise,
}: {
  riffs: Riff[];
  onChange: (riffs: Riff[]) => void;
  /** Open a song riff on the practice page. */
  onPractise: (riffId: string) => void;
  /** Open a song riff in the riff editor. */
  onEdit: (riffId: string) => void;
  /** Write a brand-new riff for this song. */
  onCreate: () => void;
}) {
  const mine = useRiffs();
  const shared = useSharedRiffs();
  const library = [...(mine ?? []), ...(shared ?? [])];
  const [picking, setPicking] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);

  return (
    <div className="space-y-3">
      {riffs.length === 0 && (
        <p className="text-sm text-ink-500 dark:text-ink-400">
          No riffs yet. Add a tab — an intro lick, a fill — then drop it into a part below.
        </p>
      )}
      {riffs.map((r) => (
        <div key={r.id} className="space-y-2 rounded-xl border border-ink-200 p-2 dark:border-ink-800">
          <div className="flex items-center gap-1">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">
                <span className="text-accent">✱</span> {r.name || 'Untitled riff'}
              </span>
              <span className="block text-xs text-ink-500">
                {getFretboardInstrument(r.instrument).label} · {r.bars.length} bar
                {r.bars.length === 1 ? '' : 's'}
              </span>
            </span>
            <button
              type="button"
              className="btn-ghost p-2"
              title="Practise this riff"
              aria-label="Practise riff"
              onClick={() => onPractise(r.id)}
              disabled={!r.notes.length}
            >
              <Play size={15} />
            </button>
            <button type="button" className="btn-ghost p-2" title="Edit riff" aria-label="Edit riff" onClick={() => onEdit(r.id)}>
              <Pencil size={15} />
            </button>
            <button
              type="button"
              className="btn-ghost p-2"
              title="Save a copy to My riffs (Drills & Skills)"
              aria-label="Save to My riffs"
              onClick={async () => {
                await saveRiffToLibrary(r);
                setSavedId(r.id);
                setTimeout(() => setSavedId((v) => (v === r.id ? null : v)), 2000);
              }}
            >
              {savedId === r.id ? <span className="text-xs text-accent">Saved</span> : <Save size={15} />}
            </button>
            <button
              type="button"
              className="btn-ghost p-2 text-red-600"
              title="Remove from this song"
              aria-label="Remove riff"
              onClick={() => {
                if (confirm(`Remove “${r.name}” from this song? It's also taken out of every part it's in.`)) {
                  onChange(riffs.filter((x) => x.id !== r.id));
                }
              }}
            >
              <Trash2 size={15} />
            </button>
          </div>
          {r.notes.length > 0 && <TabView riff={r} compact />}
        </div>
      ))}

      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary" onClick={onCreate}>
          <Plus size={15} /> New riff
        </button>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => setPicking((v) => !v)}
          disabled={!library.length}
          title={library.length ? 'Copy one of your riffs (or a shared one) into this song' : 'Write riffs in Tools → Drills & Skills → Riffs'}
        >
          <Library size={15} /> From riff library
        </button>
      </div>
      {picking && (
        <div className="flex flex-wrap gap-1.5">
          {library.map((r) => (
            <button
              key={r.id}
              type="button"
              className="chip"
              onClick={() => {
                onChange([...riffs, copyRiff(r, newId())]);
                setPicking(false);
              }}
            >
              {r.shared && <Users size={11} className="mr-1 inline" />}
              {r.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Beat positions offered within a bar: every eighth note ("1", "1&", "2" …). */
function beatOptions(barBeats: number): { value: number; label: string }[] {
  const out: { value: number; label: string }[] = [];
  for (let k = 0; k < Math.round(barBeats * 2); k++) {
    out.push({ value: k / 2, label: `${Math.floor(k / 2) + 1}${k % 2 ? '&' : ''}` });
  }
  return out;
}

const toBeats = (x: number): Beats => reduceBeats({ n: Math.round(x * 48), d: 48 });

export function PartRiffs({
  placements,
  riffs,
  barBeats,
  onChange,
}: {
  placements: RiffPlacement[];
  riffs: Riff[];
  /** Quarter-note beats per bar in this part. */
  barBeats: number;
  onChange: (placements: RiffPlacement[] | undefined) => void;
}) {
  const byId = new Map(riffs.map((r) => [r.id, r]));
  const live = placements.filter((p) => byId.has(p.riffId));
  const options = beatOptions(barBeats);
  const set = (next: RiffPlacement[]) => onChange(next.length ? next : undefined);

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-ink-200 px-3 py-2 text-xs dark:border-ink-800">
      <span className="font-medium text-accent">✱ Riffs</span>
      {live.map((p) => {
        const beat = p.beat.n / p.beat.d;
        const bar = Math.floor(beat / barBeats + 1e-6);
        const inBar = Math.round((beat - bar * barBeats) * 1000) / 1000;
        const riff = byId.get(p.riffId)!;
        const patch = (q: Partial<RiffPlacement>) =>
          set(live.map((x) => (x.id === p.id ? { ...x, ...q } : x)));
        return (
          <span
            key={p.id}
            className="flex items-center gap-1 rounded-lg bg-ink-100 px-1.5 py-1 dark:bg-ink-800"
            title={`${riff.name} — ${riffLength(riff)} beats`}
          >
            <select
              className="input h-7 w-auto max-w-[9rem] py-0 text-xs"
              value={p.riffId}
              onChange={(e) => patch({ riffId: e.target.value })}
              aria-label="Riff"
            >
              {riffs.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <span className="text-ink-500">bar</span>
            <input
              type="number"
              min={1}
              className="input h-7 w-12 py-0 text-xs"
              value={bar + 1}
              onChange={(e) => {
                const b = Math.max(1, Math.round(Number(e.target.value) || 1));
                patch({ beat: toBeats((b - 1) * barBeats + inBar) });
              }}
              aria-label="Bar"
            />
            <span className="text-ink-500">beat</span>
            <select
              className="input h-7 w-auto py-0 text-xs"
              value={inBar}
              onChange={(e) => patch({ beat: toBeats(bar * barBeats + Number(e.target.value)) })}
              aria-label="Beat"
            >
              {!options.some((o) => Math.abs(o.value - inBar) < 1e-6) && (
                <option value={inBar}>{(inBar + 1).toFixed(2)}</option>
              )}
              {options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="rounded p-0.5 text-red-600 hover:bg-ink-200 dark:hover:bg-ink-700"
              onClick={() => set(live.filter((x) => x.id !== p.id))}
              aria-label="Take this riff out of the part"
            >
              <Trash2 size={13} />
            </button>
          </span>
        );
      })}
      <button
        type="button"
        className="btn-ghost px-2 py-1 text-xs"
        disabled={!riffs.length}
        title={riffs.length ? 'Drop a song riff into this part' : 'Add a riff to the song first (Riffs, above)'}
        onClick={() => set([...live, { id: newId(), riffId: riffs[0].id, beat: { n: 0, d: 1 } }])}
      >
        <Plus size={13} /> Add riff
      </button>
    </div>
  );
}
