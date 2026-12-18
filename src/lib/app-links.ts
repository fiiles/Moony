/** Public project links shown in the About modal and in the phone's Settings (one place, so they cannot drift apart). */
export const REPO_URL = 'https://github.com/fiiles/Moony';
/**
 * The published privacy policy (the repository's PRIVACY.md). Google Play and the App Store both want it
 * reachable inside the app, not only in the store listing.
 */
export const PRIVACY_POLICY_URL = 'https://moonyfinance.com/privacy/';
/** The README is the user documentation. */
export const DOCS_URL = `${REPO_URL}#readme`;
/** Opens GitHub's issue chooser (bug report template when the repository has one). */
export const REPORT_BUG_URL = `${REPO_URL}/issues/new/choose`;
export const LICENSE_URL = `${REPO_URL}/blob/main/LICENSE`;
/** The GitHub release page of a version: its changelog section first, then the downloads. */
export const releaseUrl = (version: string) => `${REPO_URL}/releases/tag/v${version}`;
