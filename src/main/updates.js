"use strict";

// Looks at the newest GitHub release. Installing stays a user action:
// the app only points at the download, it never replaces itself.

const RELEASES_API = "https://api.github.com/repos/rawzeens/Jangkau/releases/latest";
const RELEASES_PAGE = "https://github.com/rawzeens/Jangkau/releases/latest";

function parse(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(version || "").trim());
  return match ? match.slice(1, 4).map(Number) : null;
}

function isNewer(candidate, current) {
  const a = parse(candidate);
  const b = parse(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

async function check(currentVersion) {
  const response = await fetch(RELEASES_API, {
    headers: { accept: "application/vnd.github+json", "user-agent": "Jangkau-App" },
    signal: AbortSignal.timeout(15000)
  });
  if (response.status === 404) return { available: false, checkedAt: Date.now() };
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const release = await response.json();
  const version = String(release.tag_name || "").replace(/^v/, "");
  return {
    available: isNewer(version, currentVersion),
    version,
    url: typeof release.html_url === "string" && release.html_url.startsWith("https://github.com/") ? release.html_url : RELEASES_PAGE,
    checkedAt: Date.now()
  };
}

module.exports = { RELEASES_PAGE, check, isNewer };
