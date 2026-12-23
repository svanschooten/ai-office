/**
 * Reading the results out of a search engine's page. Like `html-text`, each
 * page is gone through once, as it can be large and hold anything.
 */
import { allBetween, between, stripTags } from '../html-text';

/** One result of a search. */
export interface SearchResult {
  title: string;
  url: string;
  description: string;
}

/** A link: its address as the page has it, and its text. */
interface Link {
  href: string;
  title: string;
}

/** A link from what follows its `href="`, or nothing if a part is empty. */
function readLink(rest: string | undefined): Link | undefined {
  if (rest === undefined) return undefined;
  const quote = rest.indexOf('"');
  const tagEnd = quote === -1 ? -1 : rest.indexOf('>', quote);
  if (tagEnd === -1) return undefined;
  const href = rest.slice(0, quote);
  const title = rest.slice(tagEnd + 1);
  return href === '' || title === ''
    ? undefined
    : { href, title: stripTags(title) };
}

function result(link: Link | undefined, snippet = ''): SearchResult[] {
  return link === undefined
    ? []
    : [
        {
          title: link.title,
          url: link.href,
          description: stripTags(snippet),
        },
      ];
}

function fromDuckDuckGo(html: string): SearchResult[] {
  return allBetween(html, '<div class="result__body">', '</div>').flatMap(
    block =>
      result(
        readLink(between(block, '<a class="result__a" href="', '</a>')),
        between(block, '<p class="result__snippet">', '</p>')
      )
  );
}

function fromDuckDuckGoLite(html: string): SearchResult[] {
  const snippets = allBetween(html, '<td class="result-snippet">', '</td>');
  return allBetween(html, '<a class="result-link" href="', '</a>').flatMap(
    (link, index) => result(readLink(link), snippets[index])
  );
}

function fromBing(html: string): SearchResult[] {
  return allBetween(html, '<li class="b_algo">', '</li>').flatMap(block =>
    result(
      readLink(between(block, '<h2><a href="', '</a></h2>')),
      between(block, '<p>', '</p>')
    )
  );
}

/** Google without scripts: links go by way of `/url`, without a snippet. */
function fromGoogle(html: string): SearchResult[] {
  return allBetween(html, '<a href="/url?q=', '</a>').flatMap(rest => {
    const link = readLink(rest);
    const end = link?.href.indexOf('&amp;') ?? -1;
    if (link === undefined || end < 1) return [];
    const href = link.href.slice(0, end);
    return href.includes('google.com/')
      ? []
      : result({ ...link, href: decodeURIComponent(href) });
  });
}

/** The results on the page that a search at `url` answered with. */
export function readSearchResults(url: string, html: string): SearchResult[] {
  if (url.includes('duckduckgo.com/html/')) return fromDuckDuckGo(html);
  if (url.includes('duckduckgo.com/lite/')) return fromDuckDuckGoLite(html);
  if (url.includes('bing.com')) return fromBing(html);
  if (url.includes('google.com')) return fromGoogle(html);
  return [];
}
