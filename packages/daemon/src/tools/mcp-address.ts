/** What to look at when an MCP server isn't where the user said. */
import { existsSync } from 'node:fs';
import { release } from 'node:os';

export type OfficePlace = 'wsl' | 'container' | 'computer';

/** Where the office runs: it decides what `127.0.0.1` is. */
export function officePlace(
  kernel: string = release(),
  exists: (file: string) => boolean = existsSync
): OfficePlace {
  // A container on WSL has its kernel too
  if (exists('/.dockerenv') || exists('/run/.containerenv')) return 'container';
  return /microsoft/i.test(kernel) ? 'wsl' : 'computer';
}

const LOOPBACK = /^(localhost|127(\.\d+){3}|\[::1\])$/;

/** Why a server of one's own often can't be reached, as a sentence. */
export function unreachableHint(
  { url, local }: { url: string; local: boolean },
  place: OfficePlace = officePlace()
): string {
  const { hostname } = new URL(url);
  if (!LOOPBACK.test(hostname)) {
    return local
      ? '. Is it running, does it listen on more than its own computer, and does the firewall there let it through?'
      : '';
  }
  if (place === 'wsl') {
    return `. Is it running? The office runs in WSL, where ${hostname} is usually not the Windows around it`;
  }
  return place === 'container'
    ? `. The office runs in a container, where ${hostname} is the container itself`
    : '. Is it running?';
}

/** For an address where a web server answers, but not with MCP. */
export function pathHint(url: string): string {
  return /\/mcp(\/|$)/.test(new URL(url).pathname)
    ? ''
    : '. Is the address complete? Most end in /mcp';
}
