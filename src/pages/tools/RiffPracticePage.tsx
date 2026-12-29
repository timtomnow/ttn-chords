// Drills & Skills → Riffs → Practise: one of my riffs or a shared one.
// Practising itself is components/riffs/RiffPractice (also used for a song's
// riffs). Mine (or, for admins, any) can be edited; a shared riff can be
// copied into my library.

import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Copy, Pencil, Users } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { RiffPractice } from '@/components/riffs/RiffPractice';
import { BackToTools } from './DrillsHome';
import { saveRiffToLibrary, useRiff } from '@/db/repo';
import { useAuth } from '@/auth/AuthProvider';
import { riffSubtitle } from '@/lib/riff';
import type { Riff } from '@/types';

export function RiffPracticePage() {
  const { id } = useParams();
  const found = useRiff(id);
  const { isAdmin } = useAuth();
  if (found === undefined) return <p className="text-sm text-ink-500">Loading…</p>;
  if (found === null) {
    return (
      <div className="mx-auto max-w-3xl">
        <BackToTools to=".." label="Riffs" />
        <p className="text-sm text-ink-500">That riff doesn’t exist (it may have been deleted or unshared).</p>
      </div>
    );
  }
  return (
    <RiffPractice
      key={found.riff.id}
      riff={found.riff}
      header={<Header riff={found.riff} canEdit={found.mine || isAdmin} mine={found.mine} />}
    />
  );
}

function Header({ riff, canEdit, mine }: { riff: Riff; canEdit: boolean; mine: boolean }) {
  const navigate = useNavigate();
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <BackToTools to=".." label="Riffs" />
      <PageHeader
        title={riff.name || 'Untitled riff'}
        subtitle={riffSubtitle(riff) + (riff.shared ? ' · shared with everyone' : '')}
        actions={
          <>
            {!mine && (
              <button
                type="button"
                className="btn-secondary"
                disabled={copied}
                title="Copy this riff into My riffs, to change it your way"
                onClick={async () => {
                  await saveRiffToLibrary(riff);
                  setCopied(true);
                }}
              >
                <Copy size={15} /> {copied ? 'Copied' : 'Copy to My riffs'}
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => navigate('edit', { relative: 'path' })}
              >
                {riff.shared ? <Users size={15} /> : <Pencil size={15} />} Edit
              </button>
            )}
          </>
        }
      />
    </div>
  );
}
