// The window's side of the app's releases. The build's side is @microquant/release/build,
// and the Service Worker is @microquant/release/sw.js.

export {
  APP_FILE, checkPath, INDEX_FILE, isExternal, navigationFile, parseRelease, RELEASE_FILE, RELEASE_FORMAT, releaseChannel, releaseInfo, type Release, type ReleaseFile,
  type ReleaseInfo, type ReleaseReady, type ReleaseRequest, type ReleaseStatus,
} from './protocol.ts';
export { onReleaseReady, releaseStatus, type ReleaseController } from './window.ts';
