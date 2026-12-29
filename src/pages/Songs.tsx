import { Route, Routes } from 'react-router-dom';
import { SongList } from './songs/SongList';
import { SongView } from './songs/SongView';
import { SongEditor } from './songs/SongEditor';
import { Perform } from './songs/Perform';
import { TagBeats } from './songs/TagBeats';
import { TagGrid } from './songs/TagGrid';
import { SongRiffEdit } from './songs/SongRiffEdit';
import { SongRiffPractice } from './songs/SongRiffPractice';

export function Songs() {
  return (
    <Routes>
      <Route index element={<SongList />} />
      <Route path=":id" element={<SongView />} />
      <Route path=":id/edit" element={<SongEditor />} />
      <Route path=":id/perform" element={<Perform />} />
      <Route path=":id/tag" element={<TagBeats />} />
      <Route path=":id/tag-grid" element={<TagGrid />} />
      <Route path=":id/riffs/:riffId" element={<SongRiffEdit />} />
      <Route path=":id/riffs/:riffId/practise" element={<SongRiffPractice />} />
    </Routes>
  );
}
