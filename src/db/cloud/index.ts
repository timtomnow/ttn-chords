// Supabase-backed data layer for user-authored content. The repo (src/db/repo)
// re-exports these so components keep importing from '@/db/repo'.

export {
  useSongs,
  useSong,
  useSongsByIds,
  upsertSong,
  createSong,
  updateSong,
  updateDifficultySections,
  deleteSong,
} from './songs';
export {
  useSetlists,
  useSetlist,
  upsertSetlist,
  createSetlist,
  updateSetlist,
  deleteSetlist,
} from './setlists';
export {
  useRiffs,
  useSharedRiffs,
  useRiff,
  createRiff,
  updateRiff,
  deleteRiff,
  saveRiffToLibrary,
} from './riffs';
export { useIsOwnedSong, useSharedSongs, useAllSharedSongs, useIsSharedSong, copySongToMine, type CatalogEntry } from './songs';
export {
  useGroups,
  useGroupSections,
  useSongGroups,
  useGroupByToken,
  keepLinkedGroup,
  groupLinkUrl,
  linkSongToGroup,
  unlinkSongFromGroup,
  copySongIntoGroup,
  useGroupToken,
  type Group,
  type GroupSection,
  type LinkedGroup,
} from './groups';
export {
  useMySubmissions,
  useMySubmission,
  submitSong,
  useSubmissionComments,
  addSubmissionComment,
  useReviewQueue,
  usePendingReviewCount,
  useSubmission,
  approveSubmission,
  denySubmission,
  requestChanges,
  REVIEW_LIMIT,
  type MySubmission,
  type ReviewItem,
  type SubmissionComment,
  type SubmissionStatus,
} from './reviews';
export {
  useStorefront,
  useEntitledBundleIds,
  useBundle,
  useBundleSongTitles,
} from './bundles';
export { useSongNotes, saveMyNote, deleteNote, type SongNote } from './notes';
export {
  useNotifications,
  useUnreadNotificationCount,
  markNotificationRead,
  markAllNotificationsRead,
  deleteNotification,
  type AppNotification,
} from './notifications';
export {
  redeemCode,
  startCheckout,
  useAdminBundles,
  createBundle,
  updateBundle,
  deleteBundle,
  useAccessCodes,
  createAccessCodes,
  grantBundleByEmail,
  type BundleInput,
} from './admin';
export {
  importBundle,
  importLocalData,
  type BundleImportSummary,
  type LocalImportSummary,
} from './importLocal';
export { initCloudSync } from './init';
