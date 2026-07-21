import { createTool } from '@mastra/core/tools';
import { z } from 'zod';

/**
 * Clean HTML content to plain text
 */
function cleanHtml(html: string): string {
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extract title from HTML
 */
function extractTitle(html: string): string {
  const match = html.match(/<title>(.*?)<\/title>/i);
  return match && match[1] ? match[1].trim() : '';
}

/**
 * Web Search Tool
 * Uses DuckDuckGo HTML interface to search without an API key
 */
export function createWebSearchTool() {
  return createTool({
    id: 'web_search',
    description: 'Search the web for information using DuckDuckGo.',
    inputSchema: z.object({
      query: z.string().describe('The search query'),
    }),
    execute: async ({ query }) => {
      const url = `https://duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
      const response = await fetch(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
        },
      });

      if (!response.ok) {
        throw new Error(`Search failed: ${response.statusText}`);
      }

      const html = await response.text();
      const results: Array<{
        title: string;
        url: string;
        description: string;
      }> = [];

      // Regex to find result blocks
      // <div class="result__body">...</div>
      const resultBlocks =
        html.match(/<div class="result__body">([\s\S]*?)<\/div>/g) || [];

      for (const block of resultBlocks) {
        const titleMatch = block.match(
          /<a class="result__a" href="(.*?)">([\s\S]*?)<\/a>/
        );
        const snippetMatch = block.match(
          /<p class="result__snippet">([\s\S]*?)<\/p>/
        );

        if (titleMatch && titleMatch[1] && titleMatch[2]) {
          results.push({
            url: titleMatch[1],
            title: titleMatch[2].replace(/<[^>]+>/g, '').trim(),
            description:
              snippetMatch && snippetMatch[1]
                ? snippetMatch[1].replace(/<[^>]+>/g, '').trim()
                : '',
          });
        }
      }

      return results;
    },
  });
}

/**
 * Web Browse Tool
 * Fetches the content of a URL and returns cleaned text
 */
export function createWebBrowseTool() {
  return createTool({
    id: 'web_browse',
    description: 'Fetch the text content of a website URL.',
    inputSchema: z.object({
      url: z.string().url().describe('The URL to browse'),
    }),
    execute: async ({ url }) => {
      const response = await fetch(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
        },
      });

      if (!response.ok) {
        throw new Error(`Failed to browse ${url}: ${response.statusText}`);
      }

      const html = await response.text();

      return {
        title: extractTitle(html),
        content: cleanHtml(html),
        url: url,
      };
    },
  });
}
