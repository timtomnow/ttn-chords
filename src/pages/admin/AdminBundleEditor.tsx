// Admin: manage one group (a bundle) — who can see it, the songs linked into
// it, its share link / QR code, redeemable access codes, and direct grants.
// Songs are LINKED, not copied: a song can sit in several groups, and editing
// it changes it everywhere.

import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Check, Copy, Link2, Plus, QrCode as QrIcon, RefreshCw, Trash2 } from 'lucide-react';
import { QrCode } from '@/components/ui/QrCode';
import {
  copySongIntoGroup,
  createAccessCodes,
  deleteBundle,
  grantBundleByEmail,
  groupLinkUrl,
  linkSongToGroup,
  unlinkSongFromGroup,
  updateBundle,
  useAccessCodes,
  useAdminBundles,
  useAllSharedSongs,
  useGroupToken,
  useGroups,
  useSongs,
} from '@/db/repo';

export function AdminBundleEditor() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const bundles = useAdminBundles();
  const bundle = useMemo(() => bundles?.find((b) => b.id === id), [bundles, id]);

  const { codes, reload: reloadCodes } = useAccessCodes(id);
  const mySongs = useSongs();
  const allShared = useAllSharedSongs();
  const groups = useGroups();
  const link = useGroupToken(id);
  const linkedIds = useMemo(() => new Set(groups?.find((g) => g.id === id)?.songIds ?? []), [groups, id]);
  const bundleSongs = useMemo(
    () =>
      allShared === undefined
        ? undefined
        : allShared.filter((e) => linkedIds.has(e.song.id)).map((e) => e.song),
    [allShared, linkedIds],
  );

  // Editable fields, seeded from the bundle once it loads.
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priceDollars, setPriceDollars] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [visibility, setVisibility] = useState<'public' | 'restricted'>('restricted');
  const [listed, setListed] = useState(true);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  useEffect(() => {
    if (!bundle) return;
    setTitle(bundle.title);
    setDescription(bundle.description ?? '');
    setPriceDollars((bundle.price_cents / 100).toFixed(2));
    setIsActive(bundle.is_active);
    setVisibility(bundle.visibility);
    setListed(bundle.listed);
  }, [bundle?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const [addSongId, setAddSongId] = useState('');
  const [copySongId, setCopySongId] = useState('');
  const [codeCount, setCodeCount] = useState('5');
  const [codeError, setCodeError] = useState<string | null>(null);
  const [grantEmail, setGrantEmail] = useState('');
  const [grantMsg, setGrantMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  if (bundles === undefined) return <p className="text-sm text-ink-500">Loading…</p>;
  if (!bundle) {
    return (
      <div>
        <button className="btn-ghost mb-4" onClick={() => navigate('/admin')}>
          <ArrowLeft size={16} /> Groups
        </button>
        <p className="text-sm text-ink-500">Group not found.</p>
      </div>
    );
  }

  async function save() {
    const cents = Math.max(0, Math.round(parseFloat(priceDollars || '0') * 100)) || 0;
    await updateBundle(bundle!.id, {
      title: title.trim() || 'Untitled group',
      description: description.trim() || null,
      price_cents: cents,
      is_active: isActive,
      visibility,
      listed,
    });
    setSavedAt(Date.now());
  }

  async function removeBundle() {
    if (!confirm(`Delete “${bundle!.title}” and its codes? Its songs stay shared (they're only unlinked). This cannot be undone.`)) return;
    await deleteBundle(bundle!.id);
    navigate('/admin');
  }

  async function addShared() {
    if (!addSongId) return;
    await linkSongToGroup(bundle!.id, addSongId);
    setAddSongId('');
  }

  async function copyMine() {
    const song = mySongs?.find((s) => s.id === copySongId);
    if (!song) return;
    await copySongIntoGroup(bundle!.id, song);
    setCopySongId('');
  }

  async function genCodes() {
    setCodeError(null);
    const n = Math.min(100, Math.max(1, parseInt(codeCount, 10) || 0));
    try {
      await createAccessCodes(bundle!.id, n);
      await reloadCodes();
    } catch (err) {
      setCodeError(err instanceof Error ? err.message : String(err));
    }
  }

  async function grant() {
    setGrantMsg(null);
    try {
      await grantBundleByEmail(grantEmail, bundle!.id);
      setGrantMsg(`Granted to ${grantEmail.trim()}.`);
      setGrantEmail('');
    } catch (err) {
      setGrantMsg(String(err instanceof Error ? err.message : err));
    }
  }

  function copy(code: string) {
    void navigator.clipboard.writeText(code);
    setCopied(code);
    setTimeout(() => setCopied((c) => (c === code ? null : c)), 1500);
  }

  const availableShared = (allShared ?? []).filter((e) => !linkedIds.has(e.song.id)).map((e) => e.song);

  return (
    <div className="space-y-8">
      <div>
        <button className="btn-ghost -ml-2 mb-3" onClick={() => navigate('/admin')}>
          <ArrowLeft size={16} /> Groups
        </button>
        <h1 className="text-2xl font-semibold tracking-tight">{bundle.title}</h1>
        {bundle.is_default && (
          <p className="mt-1 text-sm text-ink-500">
            The built-in group approved songs go to by default. Set it to “Only people with access”
            to close it.
          </p>
        )}
      </div>

      {/* Fields */}
      <section className="space-y-3">
        <h2 className="label">Details</h2>
        <div className="card space-y-3 p-4">
          <div className="space-y-1">
            <label className="label" htmlFor="b-title">Title</label>
            <input id="b-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label className="label" htmlFor="b-desc">Description</label>
            <textarea
              id="b-desc"
              className="input min-h-[3.5rem] resize-y"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label className="label" htmlFor="b-price">Price (CAD)</label>
            <input
              id="b-price"
              className="input"
              inputMode="decimal"
              value={priceDollars}
              onChange={(e) => setPriceDollars(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <span className="label">Who can see its songs</span>
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  className="accent-accent"
                  checked={visibility === 'public'}
                  onChange={() => setVisibility('public')}
                />
                Everyone, guests included
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  className="accent-accent"
                  checked={visibility === 'restricted'}
                  onChange={() => setVisibility('restricted')}
                />
                Only people with access (purchase, code, grant, or share link)
              </label>
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="accent-accent"
              checked={listed}
              onChange={(e) => setListed(e.target.checked)}
            />
            Show in the Store
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="accent-accent"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            Active (off hides the group's name from everyone but admins)
          </label>
          <div className="flex items-center gap-3">
            <button className="btn-primary" onClick={() => void save()}>Save</button>
            {savedAt && <span className="text-xs text-emerald-600 dark:text-emerald-400">Saved</span>}
            {!bundle.is_default && (
              <button className="btn-danger ml-auto" onClick={() => void removeBundle()}>
                <Trash2 size={15} /> Delete group
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Songs */}
      <section className="space-y-3">
        <h2 className="label">Songs in this group</h2>
        <div className="card divide-y divide-ink-200 dark:divide-ink-800">
          {bundleSongs === undefined ? (
            <p className="px-4 py-3 text-sm text-ink-500">Loading…</p>
          ) : bundleSongs.length === 0 ? (
            <p className="px-4 py-3 text-sm text-ink-500">No songs yet.</p>
          ) : (
            bundleSongs.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <span className="truncate">
                  {s.title}
                  {s.artist ? <span className="text-ink-400"> · {s.artist}</span> : null}
                </span>
                <button
                  className="btn-ghost shrink-0"
                  onClick={() => void unlinkSongFromGroup(bundle.id, s.id)}
                  title="Take it out of this group (the song itself stays)"
                >
                  <Trash2 size={14} /> Remove
                </button>
              </div>
            ))
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="input h-9 w-auto max-w-full py-0 text-sm"
            value={addSongId}
            onChange={(e) => setAddSongId(e.target.value)}
          >
            <option value="">Add a shared song…</option>
            {availableShared.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}{s.artist ? ` · ${s.artist}` : ''}
              </option>
            ))}
          </select>
          <button className="btn-secondary" onClick={() => void addShared()} disabled={!addSongId}>
            <Plus size={15} /> Add
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="input h-9 w-auto max-w-full py-0 text-sm"
            value={copySongId}
            onChange={(e) => setCopySongId(e.target.value)}
          >
            <option value="">Publish one of my songs…</option>
            {(mySongs ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}{s.artist ? ` · ${s.artist}` : ''}
              </option>
            ))}
          </select>
          <button className="btn-secondary" onClick={() => void copyMine()} disabled={!copySongId}>
            <Plus size={15} /> Publish here
          </button>
        </div>
        <p className="text-xs text-ink-500 dark:text-ink-400">
          A shared song can be in several groups; editing it changes it everywhere. “Publish one of
          my songs” shares a copy of your song (later edits to your own copy don’t change it) —
          or submit it for review and approve it into this group.
        </p>
      </section>

      {/* Share link */}
      <section className="space-y-3">
        <h2 className="label">Share link &amp; QR code</h2>
        <div className="card space-y-3 p-4">
          {link.token === undefined ? (
            <p className="text-sm text-ink-500">Loading…</p>
          ) : link.token === null ? (
            <>
              <p className="text-sm text-ink-500 dark:text-ink-400">
                A link (and QR code) that opens a page with just this group’s songs — for anyone,
                signed in or not, even when the group is restricted. Signed-in people can keep the
                group; guests keep it on their device.
              </p>
              <button className="btn-secondary" onClick={() => void link.create()}>
                <QrIcon size={15} /> Create share link
              </button>
            </>
          ) : (
            <div className="flex flex-wrap items-start gap-4">
              <QrCode value={groupLinkUrl(link.token)} title={`QR code for ${bundle.title}`} />
              <div className="min-w-0 flex-1 space-y-2">
                <code className="block break-all rounded bg-ink-100 px-2 py-1 text-xs dark:bg-ink-800">
                  {groupLinkUrl(link.token)}
                </code>
                <div className="flex flex-wrap gap-2">
                  <button className="btn-secondary" onClick={() => copy(groupLinkUrl(link.token!))}>
                    {copied === groupLinkUrl(link.token) ? <Check size={14} /> : <Link2 size={14} />} Copy link
                  </button>
                  <button
                    className="btn-ghost"
                    onClick={() => {
                      if (confirm('Make a new link? The old link and QR code stop working.')) void link.create();
                    }}
                  >
                    <RefreshCw size={14} /> New link
                  </button>
                  <button
                    className="btn-ghost text-red-600"
                    onClick={() => {
                      if (confirm('Turn off the share link? The link and QR code stop working.')) void link.revoke();
                    }}
                  >
                    <Trash2 size={14} /> Turn off
                  </button>
                </div>
                <p className="text-xs text-ink-500 dark:text-ink-400">
                  Anyone with this link can see the group’s songs. Print or screenshot the QR code
                  for a class handout.
                </p>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Access codes */}
      <section className="space-y-3">
        <h2 className="label">Access codes</h2>
        <div className="flex flex-wrap items-center gap-2">
          <input
            className="input h-9 w-20 py-0 text-sm"
            inputMode="numeric"
            value={codeCount}
            onChange={(e) => setCodeCount(e.target.value)}
          />
          <button className="btn-secondary" onClick={() => void genCodes()}>
            <Plus size={15} /> Generate codes
          </button>
        </div>
        {codeError && <p className="text-sm text-rose-600 dark:text-rose-400">{codeError}</p>}
        <div className="card divide-y divide-ink-200 dark:divide-ink-800">
          {codes === undefined ? (
            <p className="px-4 py-3 text-sm text-ink-500">Loading…</p>
          ) : codes.length === 0 ? (
            <p className="px-4 py-3 text-sm text-ink-500">No codes yet.</p>
          ) : (
            codes.map((c) => (
              <div key={c.code} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                <span className="font-mono tracking-wider">{c.code}</span>
                <span className="ml-auto flex items-center gap-3">
                  {c.redeemed_by ? (
                    <span className="text-xs text-ink-400">redeemed</span>
                  ) : (
                    <span className="text-xs text-emerald-600 dark:text-emerald-400">available</span>
                  )}
                  <button className="btn-ghost px-2 py-1" onClick={() => copy(c.code)} title="Copy">
                    {copied === c.code ? <Check size={14} /> : <Copy size={14} />}
                  </button>
                </span>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Direct grant */}
      <section className="space-y-3">
        <h2 className="label">Grant access directly</h2>
        <div className="card space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <input
              className="input flex-1"
              type="email"
              placeholder="user@example.com"
              value={grantEmail}
              onChange={(e) => setGrantEmail(e.target.value)}
            />
            <button className="btn-secondary" onClick={() => void grant()} disabled={!grantEmail.trim()}>
              Grant
            </button>
          </div>
          {grantMsg && <p className="text-xs text-ink-600 dark:text-ink-300">{grantMsg}</p>}
          <p className="text-xs text-ink-500 dark:text-ink-400">
            The user must have signed up already (so a profile exists). This creates a free
            entitlement immediately.
          </p>
        </div>
      </section>
    </div>
  );
}
