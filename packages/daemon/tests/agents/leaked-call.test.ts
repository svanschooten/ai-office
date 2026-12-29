import { describe, expect, it } from 'vitest';
import { withoutLeakedCalls } from '../../src/agents/leaked-call';

const END = '</parameter>\n</function>\n</tool_call>';

describe('withoutLeakedCalls', () => {
  // As qwen3.5-4b sent it: the user's notice showed all of it
  it('cuts the end of the call off, and names the call written after it', () => {
    expect(
      withoutLeakedCalls({
        summary: `The site passes all checks.${END}\n<tool_call>\n<function=mark_handled>\n<parameter=messageIds>\n["ca0d"]`,
      })
    ).toEqual({
      args: { summary: 'The site passes all checks.' },
      lost: ['mark_handled'],
    });
  });

  it('cuts it off without a call after it, in lists and objects too', () => {
    expect(
      withoutLeakedCalls({ a: [`x\n${END}`], b: { c: `y${END}` }, n: 1 })
    ).toEqual({ args: { a: ['x'], b: { c: 'y' }, n: 1 }, lost: [] });
  });

  it('names a tool once', () => {
    const next = '<tool_call>\n<function=notify_worker>';
    expect(withoutLeakedCalls(`x${END}${next}${END}${next}`).lost).toEqual([
      'notify_worker',
    ]);
  });

  it('leaves the same tags in a file as they are', () => {
    for (const text of [
      '<api>\n<function name="f">\n<parameter name="a">x</parameter>\n</function>\n<function name="g"/>\n</api>\n',
      '<function><parameter>x</parameter></function>',
      "const END = '</parameter></function>';\nrun(END);\n",
      // Closed where nothing was opened, but the file goes on
      'x</parameter>\n</function>\n</api>\n',
    ]) {
      expect(withoutLeakedCalls({ content: text }).args.content).toBe(text);
    }
    const xml = '<function><parameter name="a">x</parameter></function>\n';
    expect(withoutLeakedCalls(`${xml}${END}`).args).toBe(xml.trimEnd());
  });

  it('cuts it off when the call was not closed itself', () => {
    expect(withoutLeakedCalls('x</parameter>\n</function>\n').args).toBe('x');
    expect(
      withoutLeakedCalls('x</parameter></function><function=respond>')
    ).toEqual({ args: 'x', lost: ['respond'] });
  });

  it('leaves text about such calls as it is', () => {
    const example = `Write:\n<tool_call>\n<function=respond>\n<parameter=response>\nYes\n${END}\nand end your turn.`;
    for (const text of [
      example,
      `${example}\n${example}`,
      'a </parameter> b',
    ]) {
      expect(withoutLeakedCalls({ content: text })).toEqual({
        args: { content: text },
        lost: [],
      });
    }
    // The end of the call that writes the example still goes
    expect(withoutLeakedCalls(`${example}${END}`).args).toBe(example);
  });
});
