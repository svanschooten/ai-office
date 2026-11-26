/**
 * Splitting a markdown document into sections small enough for the embedding
 * model, which only reads the first few hundred words of its input.
 */

export interface DocChunk {
  /** The headings that lead to the section, e.g. `Setup > Linux`. */
  heading: string;
  text: string;
}

/** About what the default embedding model reads. */
export const MAX_CHUNK_CHARS = 1000;
/** Repeated between the parts of a split section, so no sentence is lost. */
export const CHUNK_OVERLAP_CHARS = 150;

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s*(```|~~~)/;

/** The sections of a document, by heading; long ones are split further. */
export function chunkMarkdown(
  source: string,
  maxChars = MAX_CHUNK_CHARS,
  overlap = CHUNK_OVERLAP_CHARS
): DocChunk[] {
  const chunks: DocChunk[] = [];
  const path: { level: number; title: string }[] = [];
  let body: string[] = [];
  let inFence = false;

  const flush = () => {
    const text = body.join('\n').trim();
    body = [];
    if (text === '') return;
    const heading = path.map(p => p.title).join(' > ');
    for (const part of splitText(text, maxChars, overlap)) {
      chunks.push({ heading, text: part });
    }
  };

  for (const line of source.replace(/\r\n/g, '\n').split('\n')) {
    if (FENCE.test(line)) inFence = !inFence;
    const match = inFence ? null : HEADING.exec(line);
    if (match === null) {
      body.push(line);
      continue;
    }
    flush();
    const level = match[1]!.length;
    while (path.length > 0 && path.at(-1)!.level >= level) path.pop();
    path.push({ level, title: match[2]! });
  }
  flush();
  // A document of headings only is still findable
  if (chunks.length === 0 && path.length > 0) {
    const heading = path.map(p => p.title).join(' > ');
    chunks.push({ heading, text: heading.slice(0, maxChars) });
  }
  return chunks;
}

/**
 * Parts of at most `maxChars`, cut at a paragraph, line, sentence or word
 * boundary, each starting with the end of the one before.
 */
export function splitText(
  text: string,
  maxChars: number,
  overlap: number
): string[] {
  const parts: string[] = [];
  let start = 0;
  while (text.length - start > maxChars) {
    const window = text.slice(start, start + maxChars);
    const cut = cutPoint(window);
    parts.push(window.slice(0, cut).trim());
    // Always forward, also when the cut falls inside the overlap
    let next = start + Math.max(1, cut - overlap);
    // Don't begin in the middle of a word
    const space = text.slice(next, start + cut).search(/\s/);
    if (space >= 0) next += space + 1;
    start = next;
  }
  parts.push(text.slice(start).trim());
  return parts.filter(part => part !== '');
}

function cutPoint(window: string): number {
  const earliest = Math.floor(window.length / 2);
  for (const boundary of ['\n\n', '\n', '. ', ' ']) {
    const at = window.lastIndexOf(boundary);
    if (at >= earliest) return at + boundary.length;
  }
  return window.length;
}
