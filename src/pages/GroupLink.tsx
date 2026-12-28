// The page a group's share link / QR code opens (/g/:token): just that group's
// songs, for anyone — signed in, guest, or neither. No app shell, no session
// needed (the songs come from the group_by_token RPC). Tapping a song shows it
// read-only; "Add to my Songs" keeps the group (signed in: lasting access;
// guest: remembered on this device) and opens the full app.

import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ChevronRight, Music, Plus } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { Logo } from '@/components/layout/Logo';
import { SongSheet } from '@/pages/songs/SongView';
import { keepLinkedGroup, useGroupByToken } from '@/db/repo';

export function GroupLink() {
  const { token, songId } = useParams<{ token: string; songId?: string }>();
  const group = useGroupByToken(token);
  const navigate = useNavigate();
  const { session, isGuest, continueAsGuest } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inApp = Boolean(session) || isGuest;

  async function keep(asGuest = false) {
    if (!token) return;
    setBusy(true);
    setError('');
    try {
      if (asGuest) continueAsGuest();
      await keepLinkedGroup(token);
      navigate('/songs');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const song = songId ? group?.songs.find((s) => s.id === songId) : undefined;

  return (
    <div className="mx-auto min-h-screen max-w-3xl px-4 pb-16 pt-6">
      <header className="mb-6 flex items-center justify-between gap-3">
        <Logo />
        {inApp && (
          <Link to="/songs" className="btn-ghost text-sm">
            Open the app
          </Link>
        )}
      </header>

      {group === undefined ? (
        <p className="text-sm text-ink-500">Loading…</p>
      ) : group === null ? (
        <div className="card p-6 text-center">
          <h1 className="text-lg font-semibold">This link doesn’t work any more</h1>
          <p className="mt-1 text-sm text-ink-500">Ask whoever shared it for a new one.</p>
        </div>
      ) : song ? (
        <div>
          <button className="btn-ghost -ml-2 mb-4" onClick={() => navigate(`/g/${token}`)}>
            <ArrowLeft size={16} /> {group.title}
          </button>
          <SongSheet song={song} preview />
        </div>
      ) : (
        <div className="space-y-5">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{group.title}</h1>
            {group.description && <p className="mt-1 text-sm text-ink-500">{group.description}</p>}
            <p className="mt-1 text-xs text-ink-400">
              {group.songs.length} song{group.songs.length === 1 ? '' : 's'}
            </p>
          </div>

          <section className="card space-y-2 p-4">
            {inApp ? (
              <>
                <p className="text-sm text-ink-600 dark:text-ink-300">
                  Keep these songs in your <strong>Songs</strong> to perform them, use them in setlists, and
                  more{session ? '' : ' (as a guest they’re kept on this device)'}.
                </p>
                <button className="btn-primary" disabled={busy} onClick={() => void keep()}>
                  <Plus size={16} /> Add to my Songs
                </button>
              </>
            ) : (
              <>
                <p className="text-sm text-ink-600 dark:text-ink-300">
                  Browse the songs below, or open them in the app to perform them.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button className="btn-primary" disabled={busy} onClick={() => void keep(true)}>
                    Continue as guest
                  </button>
                  <Link to={`/auth`} className="btn-secondary" onClick={() => token && void keepLinkedGroup(token)}>
                    Sign in
                  </Link>
                </div>
                <p className="text-xs text-ink-400">
                  Signed in, open this link again and tap “Add to my Songs” to keep the group on every
                  device.
                </p>
              </>
            )}
            {error && <p className="text-sm text-red-600">{error}</p>}
          </section>

          {group.songs.length === 0 ? (
            <p className="text-sm text-ink-400">No songs in this group yet.</p>
          ) : (
            <ul className="space-y-2">
              {group.songs.map((s) => (
                <li key={s.id}>
                  <Link
                    to={`/g/${token}/${s.id}`}
                    className="card flex items-center justify-between gap-3 px-4 py-3 transition hover:border-accent"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium">{s.title}</div>
                      <div className="truncate text-sm text-ink-500 dark:text-ink-400">
                        {[s.artist, s.key && `Key ${s.key}`].filter(Boolean).join(' · ') || '—'}
                      </div>
                    </div>
                    <ChevronRight size={16} className="shrink-0 text-ink-400" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <p className="flex items-center gap-1 text-xs text-ink-400">
            <Music size={12} /> Shared with TTN Chords
          </p>
        </div>
      )}
    </div>
  );
}
