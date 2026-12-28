/**
 * Checks on hand-in (ADR-022): the commands a project, or a position, judges
 * a task by when it is submitted, and what came of them.
 */
import { wrapExternal } from './external-content';

/** Given instead of check ids to a task that no check applies to. */
export const NO_CHECKS = 'none';

/** The id of a result that says the project's file can't be read. */
export const CHECKS_FILE_RESULT = 'checks-file';

/** How often failed required checks send one task straight back. */
export const MAX_CHECK_BOUNCES = 3;

export interface CheckDefinition {
  id: string;
  /** Run with `sh -c` in the project folder, in the sandbox. */
  command: string;
  timeout_seconds: number;
  /** A task can't be accepted while it fails. */
  required: boolean;
  /** The container image, instead of the position's or the office's. */
  image?: string | undefined;
}

export const CHECK_OUTCOMES = ['passed', 'failed', 'not_run'] as const;
export type CheckOutcome = (typeof CHECK_OUTCOMES)[number];

export interface CheckResult {
  id: string;
  command: string;
  required: boolean;
  timeoutSeconds?: number | undefined;
  /** The check's own image, if it names one. */
  image?: string | undefined;
  outcome: CheckOutcome;
  /** Unset when it did not run, or was stopped at its timeout. */
  exitCode?: number | undefined;
  timedOut?: boolean | undefined;
  durationMs?: number | undefined;
  /** The end of what it printed. */
  output?: string | undefined;
  /** Why it did not run. */
  reason?: string | undefined;
  /** Scripts it runs that were changed since the work started. */
  changed?: string[] | undefined;
}

/** The last time a task's checks ran. */
export interface CheckRun {
  at: string;
  results: CheckResult[];
  /** How often failed checks sent the task back since it was last handed out. */
  bounces: number;
}

/** The required checks of a run that failed. */
export function failedChecks(run: CheckRun | undefined): CheckResult[] {
  return (run?.results ?? []).filter(r => r.required && r.outcome === 'failed');
}

/** One line on a result: `tests (npm test): failed, exit code 1`. */
export function checkLine(result: CheckResult): string {
  const how =
    result.outcome === 'passed'
      ? 'passed'
      : result.outcome === 'not_run'
        ? `not run${result.reason === undefined ? '' : `: ${result.reason}`}`
        : result.timedOut === true
          ? 'failed, stopped at its timeout'
          : result.exitCode === undefined
            ? 'failed'
            : `failed, exit code ${result.exitCode}`;
  const weight = result.required ? '' : ' (not required)';
  const command = result.command === '' ? '' : ` (\`${result.command}\`)`;
  const changed =
    result.changed === undefined
      ? ''
      : `; changed since the work started: ${result.changed.join(', ')}`;
  return `${result.id}${command}: ${how}${weight}${changed}`;
}

/** Said to a model when a script that a check runs was changed; else empty. */
export function changedScripts(results: readonly CheckResult[]): string {
  const files = [...new Set(results.flatMap(r => r.changed ?? []))];
  return files.length === 0
    ? ''
    : `\n\nA check runs ${files.join(', ')}, which was changed since the work started, so what the check says may mean nothing. The user may have done that, to mend it, so don't have it put back on a guess. If the project doesn't ask for that change, tell the user, who can put it back or accept it as it is.`;
}

/** A fence longer than any run of backticks in the text. */
export function fenced(text: string): string {
  const longest = Math.max(
    2,
    ...Array.from(text.matchAll(/`+/g), m => m[0].length)
  );
  const fence = '`'.repeat(longest + 1);
  return `${fence}text\n${text}\n${fence}`;
}

/**
 * Results as markdown; what failed comes with the end of its output. For a
 * model, `marked` wraps that output as text from the sandbox (ADR-024), as
 * `execute_command` does with what it prints.
 */
export function renderChecks(
  results: readonly CheckResult[],
  { marked = false }: { marked?: boolean } = {}
): string {
  return results
    .map(result => {
      const output = result.output ?? '';
      if (result.outcome !== 'failed' || output === '') {
        return `- ${checkLine(result)}`;
      }
      const text = fenced(output);
      return `- ${checkLine(result)}\n\n${
        marked ? wrapExternal(text, 'sandbox', result.command) : text
      }`;
    })
    .join('\n');
}

/** The checks a task will be judged by, as markdown. */
export function renderDefinitions(checks: readonly CheckDefinition[]): string {
  return checks
    .map(
      c => `- ${c.id}: \`${c.command}\`${c.required ? '' : ' (not required)'}`
    )
    .join('\n');
}
