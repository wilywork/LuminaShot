import { repository, repositoryUrl as githubUrl } from "../src/lib/projectLinks";
export { githubUrl };

const installers = {
  Windows: "_x64-setup.exe",
  Linux: "_amd64.deb",
  macOS: "_universal.dmg",
};
export type System = keyof typeof installers;

export function detectSystem({ userAgent, platform, maxTouchPoints }: Navigator): System | null {
  if (/Android|iPhone|iPad|iPod|CrOS|Windows Phone|Mobile/i.test(userAgent)) return null;
  if (/Windows/i.test(userAgent)) return "Windows";
  if (/Macintosh|Mac OS X/i.test(userAgent)) return maxTouchPoints > 1 ? null : "macOS";
  if (/Linux/i.test(userAgent) && !/arm|aarch64|i[3-6]86/i.test(`${platform} ${userAgent}`)) return "Linux";
  return null;
}

type Release = { tag_name: string; assets: { name: string; browser_download_url: string }[] };

export function installerUrl(release: Release, system: System) {
  const version = release.tag_name.replace(/^v/, "");
  const name = `luminashot_${version}${installers[system]}`;
  const url = `${githubUrl}/releases/download/${release.tag_name}/${name}`;
  return release.assets.some(asset => asset.name === name && asset.browser_download_url === url)
    ? url : null;
}

// Share the initial request with all buttons and refresh on clicks in older tabs.
let pending: Promise<Release> | undefined;
let expires = 0;
export function latestRelease(): Promise<Release> {
  if (!pending || Date.now() >= expires) {
    expires = Date.now() + 60_000;
    pending = fetch(`https://api.github.com/repos/${repository}/releases/latest`, {
      cache: "no-cache",
      signal: AbortSignal.timeout(10000),
    }).then(async response => {
      if (!response.ok) throw new Error("Release unavailable");
      return await response.json() as Release;
    }).catch(error => {
      pending = undefined;
      throw error;
    });
  }
  return pending;
}
