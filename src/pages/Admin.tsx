import { Route, Routes } from 'react-router-dom';
import { RequireAdmin } from '@/auth/RequireAdmin';
import { AdminBundles } from './admin/AdminBundles';
import { AdminBundleEditor } from './admin/AdminBundleEditor';
import { AdminReviews } from './admin/AdminReviews';
import { AdminReview } from './admin/AdminReview';

export function Admin() {
  return (
    <Routes>
      <Route element={<RequireAdmin />}>
        <Route index element={<AdminBundles />} />
        <Route path="bundles/:id" element={<AdminBundleEditor />} />
        <Route path="reviews" element={<AdminReviews />} />
        <Route path="reviews/:id" element={<AdminReview />} />
      </Route>
    </Routes>
  );
}
