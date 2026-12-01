import { describe, it, expect } from 'vitest';
import { CLEARED, LookupFilter } from '../../src/agents/lookup-filter';

const big = 'x'.repeat(1000);

/** One step: a call and its result. */
const step = (id: string, toolName: string, value: string) => [
  {
    role: 'assistant' as const,
    content: [
      { type: 'tool-call' as const, toolCallId: id, toolName, input: '{}' },
    ],
  },
  {
    role: 'tool' as const,
    content: [
      {
        type: 'tool-result' as const,
        toolCallId: id,
        toolName,
        output: { type: 'text' as const, value },
      },
    ],
  },
];

const run = (prompt: any[]) =>
  new LookupFilter().processLLMRequest({ prompt } as any)?.prompt ?? prompt;

const resultOf = (prompt: any[], id: string) =>
  prompt
    .flatMap(m => (m.role === 'tool' ? m.content : []))
    .find((p: any) => p.toolCallId === id).output.value;

describe('LookupFilter', () => {
  it('clears old lookup results but keeps their calls', () => {
    const prompt = [
      ...step('a', 'read_file', big),
      ...step('b', 'read_file', big),
      ...step('c', 'read_file', big),
    ];
    const sent = run(prompt);
    expect(resultOf(sent, 'a')).toBe(CLEARED);
    expect(resultOf(sent, 'b')).toBe(big);
    expect(resultOf(sent, 'c')).toBe(big);
    expect(JSON.stringify(sent)).toContain('"toolCallId":"a"');
    // The stored prompt is left as it was
    expect(resultOf(prompt, 'a')).toBe(big);
  });

  it('keeps small results, and what the agent changed', () => {
    const sent = run([
      ...step('a', 'read_file', 'short'),
      ...step('w', 'write_file', big),
      ...step('b', 'read_file', big),
      ...step('c', 'read_file', big),
    ]);
    expect(resultOf(sent, 'a')).toBe('short');
    expect(resultOf(sent, 'w')).toBe(big);
  });

  it('counts only steps that looked something up', () => {
    const sent = run([
      ...step('a', 'read_file', big),
      ...step('w1', 'write_file', 'ok'),
      ...step('w2', 'task_update', 'ok'),
      ...step('w3', 'mark_handled', 'ok'),
    ]);
    expect(resultOf(sent, 'a')).toBe(big);
  });
});
