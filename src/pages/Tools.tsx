import { Route, Routes } from 'react-router-dom';
import { ToolsHome } from './tools/ToolsHome';
import { MetronomePage } from './tools/MetronomePage';
import { TunerPage } from './tools/TunerPage';
import { ChordDiagramsPage } from './tools/ChordDiagramsPage';
import { FretboardPage } from './tools/FretboardPage';
import { DrillsHome } from './tools/DrillsHome';
import { ScaleDrillPage } from './tools/ScaleDrillPage';
import { IntervalQuizPage } from './tools/IntervalQuizPage';
import { ProgressionQuizPage } from './tools/ProgressionQuizPage';
import { RiffsHome } from './tools/RiffsHome';
import { RiffPracticePage } from './tools/RiffPracticePage';
import { RiffEditPage } from './tools/RiffEditPage';

export function Tools() {
  return (
    <Routes>
      <Route index element={<ToolsHome />} />
      <Route path="metronome" element={<MetronomePage />} />
      <Route path="tuner" element={<TunerPage />} />
      <Route path="diagrams" element={<ChordDiagramsPage />} />
      <Route path="fretboard" element={<FretboardPage />} />
      <Route path="drills" element={<DrillsHome />} />
      <Route path="drills/scales" element={<ScaleDrillPage />} />
      <Route path="drills/intervals" element={<IntervalQuizPage />} />
      <Route path="drills/progressions" element={<ProgressionQuizPage />} />
      <Route path="drills/riffs" element={<RiffsHome />} />
      <Route path="drills/riffs/:id" element={<RiffPracticePage />} />
      <Route path="drills/riffs/:id/edit" element={<RiffEditPage />} />
    </Routes>
  );
}
