// A page published to a site that builds itself carries a plain message from
// the server (server/pseo/siteDeployRun.js) saying what that site's deploy is
// doing. These first sentences must match the server's exactly.
const BUILDING = 'The website is still building this page.';
const FAILED = "The website's update failed, so this page isn't live yet.";

// 'building' | 'failed' | null
export function siteDeployState(entry) {
  const msg = entry?.generation_error || '';
  if (msg.startsWith(BUILDING)) return 'building';
  if (msg.startsWith(FAILED)) return 'failed';
  return null;
}

// The message without the technical "(GitHub: owner/repo@branch, commit abc1234)" reference.
export function siteDeployText(entry) {
  return (entry?.generation_error || '').replace(/\s*\(GitHub: [^)]*\)\s*$/, '');
}
