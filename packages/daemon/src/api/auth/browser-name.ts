/** `Firefox on Windows`, from what a browser says it is (`User-Agent`). */

// The first that fits: most browsers also claim to be Chrome or Safari
const BROWSERS: readonly [RegExp, string][] = [
  [/\bEdg(e|A|iOS)?\//, 'Edge'],
  [/\bOPR\//, 'Opera'],
  [/\b(Firefox|FxiOS)\//, 'Firefox'],
  [/\b(Chrome|CriOS|HeadlessChrome)\//, 'Chrome'],
  [/\bSafari\//, 'Safari'],
];
const SYSTEMS: readonly [RegExp, string][] = [
  [/\bAndroid\b/, 'Android'],
  [/\biPhone\b/, 'iPhone'],
  [/\biPad\b/, 'iPad'],
  [/\bWindows\b/, 'Windows'],
  [/\bMac OS X\b/, 'macOS'],
  [/\bCrOS\b/, 'ChromeOS'],
  [/\bLinux\b/, 'Linux'],
];

export function browserName(client: string | undefined): string {
  if (client === undefined || client === '') return 'Unknown';
  const first = (list: typeof BROWSERS) =>
    list.find(([pattern]) => pattern.test(client))?.[1];
  const browser = first(BROWSERS);
  const system = first(SYSTEMS);
  if (browser === undefined) return client.slice(0, 60);
  return system === undefined ? browser : `${browser} on ${system}`;
}
