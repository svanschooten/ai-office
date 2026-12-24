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

const runBatches = (prompt: any[]) =>
  new LookupFilter('batches').processLLMRequest({ prompt } as any)?.prompt ??
  prompt;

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

describe('LookupFilter in batches', () => {
  const reads = (count: number, chars: number) =>
    Array.from({ length: count }, (_, i) =>
      step(`r${i}`, 'read_file', 'x'.repeat(chars))
    ).flat();
  const clearedIn = (prompt: any[]) =>
    runBatches(prompt)
      .flatMap((m: any) => (m.role === 'tool' ? m.content : []))
      .filter((p: any) => p.output.value === CLEARED)
      .map((p: any) => p.toolCallId);

  it('keeps every file of a model that opens them one by one', () => {
    expect(clearedIn(reads(25, 12_000))).toEqual([]);
  });

  it('clears a whole batch once enough lookups follow it', () => {
    // Ten reads of a little over 10,000 characters fill a batch
    expect(clearedIn(reads(29, 10_000))).toEqual([]);
    expect(clearedIn(reads(30, 10_000))).toEqual(
      Array.from({ length: 10 }, (_, i) => `r${i}`)
    );
  });

  it('keeps less than twenty when they are long', () => {
    // Two reads fill a batch, and five more are the most that stay
    expect(clearedIn(reads(6, 60_000))).toEqual([]);
    expect(clearedIn(reads(7, 60_000))).toEqual(['r0', 'r1']);
    expect(clearedIn(reads(20, 60_000))).toHaveLength(14);
  });

  it('keeps what the latest step looked up, however much it is', () => {
    const calls = reads(40, 60_000);
    const atOnce = [
      ...step('old', 'read_file', 'x'.repeat(100_000)),
      ...calls.filter(m => m.role === 'assistant'),
      ...calls.filter(m => m.role === 'tool'),
    ];
    expect(clearedIn(atOnce)).toEqual(['old']);
    const next = [...atOnce, ...step('next', 'read_file', 'short')];
    expect(clearedIn(next)).toContain('r0');
  });

  it.each([
    [10_000, 4],
    [60_000, 27],
  ])(
    'changes what was sent before only when a batch goes',
    (chars, batches) => {
      const all = reads(60, chars);
      let changes = 0;
      let before: any[] = [];
      for (let messages = 2; messages <= all.length; messages += 2) {
        const sent = runBatches(all.slice(0, messages));
        const start = JSON.stringify(sent.slice(0, before.length));
        if (start !== JSON.stringify(before)) changes++;
        before = sent;
      }
      expect(changes).toBe(batches);
    }
  );

  it('counts an image for its tokens, not for its data', () => {
    const image = (id: string): any[] => {
      const [call, result] = step(id, 'read_file', '') as any[];
      result.content[0].output = {
        type: 'content',
        value: [
          { type: 'media', data: 'A'.repeat(500_000), mediaType: 'image/png' },
        ],
      };
      return [call, result];
    };
    expect(clearedIn([...image('i'), ...reads(25, 1_000)])).toEqual([]);
  });

  it('keeps what the agent changed', () => {
    const prompt = [
      ...step('w', 'write_file', 'x'.repeat(200_000)),
      ...reads(40, 10_000),
    ];
    expect(clearedIn(prompt)).not.toContain('w');
    expect(clearedIn(prompt)).toContain('r0');
  });
});
