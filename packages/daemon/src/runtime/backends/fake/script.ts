/**
 * The script of a `fake` backend: which call gets which answer. Rules are
 * tried in order; the first that fits answers.
 */
import * as fs from 'fs';
import * as yaml from 'yaml';
import { z } from 'zod';
import { ConfigurationError } from '@ai-office/core/errors';

const pattern = z.string().refine(
  source => {
    try {
      new RegExp(source);
      return true;
    } catch {
      return false;
    }
  },
  { message: 'not a regular expression' }
);

const ReplySchema = z.strictObject({
  text: z.string().optional(),
  /** Answered as JSON text, for calls that ask for structured output. */
  object: z.unknown().optional(),
  /** Tool calls, so the agent loop goes on. */
  tools: z
    .array(
      z.strictObject({
        name: z.string().min(1),
        args: z.record(z.string(), z.unknown()).default({}),
      })
    )
    .optional(),
  latency_ms: z.number().int().min(0).optional(),
  /** Fail the call the way a provider would. */
  error: z
    .strictObject({
      status: z.number().int().min(400).max(599),
      message: z.string().optional(),
      retry_after: z.number().min(0).optional(),
    })
    .optional(),
  tokens: z
    .strictObject({
      input: z.number().int().min(0),
      output: z.number().int().min(0),
    })
    .optional(),
});

const RuleSchema = z.strictObject({
  name: z.string().optional(),
  /** Which agent: matched against its system prompt. */
  agent: pattern.optional(),
  /** Matched against the message the call is to answer. */
  match: pattern.optional(),
  /** For the step that follows the result of this tool. */
  after_tool: z.string().optional(),
  /**
   * Only the nth call, counted from 1, among the calls whose system prompt
   * `agent` matches (all calls without `agent`). Counted by the pattern, so a
   * prompt that changes from call to call doesn't start the count again.
   */
  turn: z.number().int().min(1).optional(),
  /** Answers at most this often. */
  times: z.number().int().min(1).optional(),
  /**
   * Values read from the prompt (the last match of the first group) and put
   * into the reply as `${name}`. The rule only fits if all are found.
   */
  capture: z.record(z.string(), pattern).optional(),
  reply: ReplySchema,
});

const ScriptSchema = z.strictObject({
  rules: z.array(RuleSchema).default([]),
  /** For a call no rule fits. */
  default: ReplySchema.default({ text: 'Done.' }),
});

export type FakeReply = z.infer<typeof ReplySchema>;
export type FakeScript = z.infer<typeof ScriptSchema>;
export type FakeScriptInput = z.input<typeof ScriptSchema>;

/** What a call looks like to the script. */
export interface FakePrompt {
  system: string;
  /** The last user message, or the result of the last tool. */
  last: string;
  /** The tool whose result is last, if one is. */
  afterTool: string | undefined;
  /** Everything sent, for captures. */
  all: string;
}

export interface FakeAnswer {
  /** The rule that answered; undefined for the default reply. */
  rule: string | undefined;
  /** Calls with this exact system prompt so far, this one included. */
  turn: number;
  reply: FakeReply;
}

export function parseFakeScript(value: unknown, source = 'script'): FakeScript {
  const result = ScriptSchema.safeParse(value ?? {});
  if (!result.success) {
    const problems = result.error.issues
      .map(i => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('; ');
    throw new ConfigurationError(
      `Invalid fake backend script ${source}: ${problems}`
    );
  }
  return result.data;
}

export function loadFakeScript(file: string): FakeScript {
  let value: unknown;
  try {
    value = yaml.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    // A parse error quotes the file: say only that it failed
    const code = (error as NodeJS.ErrnoException).code ?? 'not valid YAML';
    throw new ConfigurationError(
      `Can't read fake backend script ${file}: ${code}`
    );
  }
  return parseFakeScript(value, file);
}

/** Picks the reply for each call, counting as it goes. */
export class ScriptPlayer {
  private readonly turns = new Map<string, number>();
  private readonly used = new Map<number, number>();
  /** The system prompt of every call so far, this one included. */
  private readonly systems: string[] = [];

  constructor(private readonly script: FakeScript) {}

  answer(prompt: FakePrompt): FakeAnswer {
    const turn = (this.turns.get(prompt.system) ?? 0) + 1;
    this.turns.set(prompt.system, turn);
    this.systems.push(prompt.system);
    for (const [index, rule] of this.script.rules.entries()) {
      const used = this.used.get(index) ?? 0;
      if (rule.times !== undefined && used >= rule.times) continue;
      if (rule.turn !== undefined && rule.turn !== this.callsOf(rule.agent)) {
        continue;
      }
      // The step after a tool result is only for a rule that expects it
      if (rule.after_tool !== prompt.afterTool) continue;
      if (!fits(rule.agent, prompt.system)) continue;
      if (!fits(rule.match, prompt.last)) continue;
      const values = captured(rule.capture ?? {}, prompt.all);
      if (values === undefined) continue;
      this.used.set(index, used + 1);
      return {
        rule: rule.name ?? `rule ${index + 1}`,
        turn,
        reply: fill(rule.reply, values) as FakeReply,
      };
    }
    return { rule: undefined, turn, reply: this.script.default };
  }

  /** How many calls so far an `agent` pattern matches. */
  private callsOf(agent: string | undefined): number {
    if (agent === undefined) return this.systems.length;
    const pattern = new RegExp(agent);
    return this.systems.filter(system => pattern.test(system)).length;
  }
}

function fits(source: string | undefined, text: string): boolean {
  return source === undefined || new RegExp(source).test(text);
}

function captured(
  captures: Record<string, string>,
  text: string
): Map<string, string> | undefined {
  const values = new Map<string, string>();
  for (const [name, source] of Object.entries(captures)) {
    const last = Array.from(text.matchAll(new RegExp(source, 'g'))).at(-1);
    const value = last?.[1] ?? last?.[0];
    if (value === undefined) return undefined;
    values.set(name, value);
  }
  return values;
}

/** `value` with every `${name}` in its strings replaced. */
function fill(value: unknown, values: Map<string, string>): unknown {
  if (typeof value === 'string') {
    return value.replace(
      /\$\{(\w+)\}/g,
      (whole, name: string) => values.get(name) ?? whole
    );
  }
  if (Array.isArray(value)) return value.map(v => fill(v, values));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, fill(v, values)])
  );
}
