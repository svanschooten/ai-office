import { describe, expect, it } from 'vitest';
import {
  allPages,
  answerError,
  ApiRequestError,
  FrameParser,
  reasonFor,
} from '@svanschooten/ai-office-contract';

describe('FrameParser', () => {
  it('cuts frames out of text arriving in pieces', () => {
    const parser = new FrameParser();
    expect(parser.push('id: 1\nda')).toEqual([]);
    expect(parser.push('ta: {"a":1}\n\nid: 2\n')).toEqual([
      { id: 1, data: '{"a":1}' },
    ]);
    expect(parser.push('data: {}\n\n')).toEqual([{ id: 2, data: '{}' }]);
  });

  it('takes CRLF line ends and frames with only an id', () => {
    const parser = new FrameParser();
    expect(parser.push('id: 7\r\n\r\n')).toEqual([{ id: 7 }]);
  });

  it('skips comments and empty frames', () => {
    const parser = new FrameParser();
    expect(parser.push(': ping\n\n\n')).toEqual([]);
  });
});

describe('answerError', () => {
  it("uses the API's code and message", () => {
    const error = answerError(
      409,
      JSON.stringify({ error: { code: 'conflict', message: 'Taken' } })
    );
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({
      status: 409,
      code: 'conflict',
      message: 'Taken',
    });
  });

  it('keeps what the error is about, and only well-formed entries', () => {
    const error = answerError(
      409,
      JSON.stringify({
        error: {
          code: 'conflict',
          message: 'In use',
          details: [
            { path: 'ceo', message: 'The CEO uses it' },
            { path: 3 },
            'nonsense',
          ],
        },
      })
    );
    expect(error.details).toEqual([
      { path: 'ceo', message: 'The CEO uses it' },
    ]);
    expect(
      answerError(400, JSON.stringify({ error: { message: 'x' } })).details
    ).toEqual([]);
  });

  it('says when the answer is not from the API', () => {
    const error = answerError(502, '<html>Bad gateway</html>');
    expect(error.code).toBeUndefined();
    expect(error.message).toContain("HTTP 502, and not the API's answer");
  });
});

describe('reasonFor', () => {
  it('names the innermost cause', () => {
    const error = new Error('fetch failed', {
      cause: new Error('connect ECONNREFUSED'),
    });
    expect(reasonFor(error)).toBe('connect ECONNREFUSED');
  });

  it('falls back to the code when there is no message', () => {
    const error = Object.assign(new Error(''), { code: 'ECONNRESET' });
    expect(reasonFor(error)).toBe('ECONNRESET');
    expect(reasonFor('plain')).toBe('plain');
  });
});

describe('allPages', () => {
  it('follows the cursor to the last page', async () => {
    const pages: Record<string, { items: number[]; nextCursor?: string }> = {
      start: { items: [1, 2], nextCursor: 'b' },
      b: { items: [3] },
    };
    const seen: unknown[] = [];
    const items = await allPages(async query => {
      seen.push(query);
      return pages[query.cursor ?? 'start']!;
    });
    expect(items).toEqual([1, 2, 3]);
    expect(seen).toEqual([
      { limit: 200, cursor: undefined },
      { limit: 200, cursor: 'b' },
    ]);
  });

  it('stops at max, asking only for what is left', async () => {
    const seen: number[] = [];
    const page = async (query: { limit: number; cursor?: string }) => {
      seen.push(query.limit);
      const from = Number(query.cursor ?? 0);
      const items = Array.from({ length: query.limit }, (_, i) => from + i);
      return { items, nextCursor: String(from + query.limit) };
    };
    expect(await allPages(page, { max: 250 })).toHaveLength(250);
    expect(seen).toEqual([200, 50]);
    expect(await allPages(page, { max: 0 })).toEqual([]);
    expect(seen).toHaveLength(2);
  });
});
