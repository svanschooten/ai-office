/**
 * Notices when a script that a check runs, such as `check.js` of `node
 * check.js`, is changed during a project: what the check says may mean
 * nothing then. It only tells; the change can be what the project is for.
 */

import { createHash } from 'crypto';
import * as path from 'path';
import type { CheckDefinition } from '@svanschooten/ai-office-core/checks';
import {
  readBytesGuarded,
  resolveInside,
} from '@svanschooten/ai-office-core/fs-guard';
import type { Project } from '@svanschooten/ai-office-core/types';
import type { OfficeDatabase } from '../store/office-database';

/** The hash of each script, by path. */
type Scripts = Record<string, string>;

export class CheckScripts {
  constructor(private readonly database: Pick<OfficeDatabase, 'state'>) {}

  /**
   * The scripts a check runs that are not as they were when the office first
   * saw this command of it. One that wasn't there then is the team's own, and
   * left out.
   */
  async changed(project: Project, check: CheckDefinition): Promise<string[]> {
    const stored = await this.database.state.get(keyOf(project, check));
    if (stored === undefined) {
      await this.accept(project, check);
      return [];
    }
    return Object.entries(JSON.parse(stored) as Scripts)
      .filter(([file, was]) => hashOf(project.rootDirectory, file) !== was)
      .map(([file]) => file);
  }

  /** From now on, what a check runs is right as it is. */
  async accept(project: Project, check: CheckDefinition): Promise<void> {
    const scripts: Scripts = {};
    for (const file of scriptsOf(check.command)) {
      const hash = hashOf(project.rootDirectory, file);
      if (hash !== undefined) scripts[file] = hash;
    }
    await this.database.state.set(
      keyOf(project, check),
      JSON.stringify(scripts)
    );
  }
}

/** By command too: positions can have different checks with the same id. */
function keyOf(project: Project, check: CheckDefinition): string {
  const command = createHash('sha256').update(check.command).digest('hex');
  return `check-scripts:${project.id}:${check.id}:${command}`;
}

/** Programs that run the file they are given. */
const INTERPRETER =
  /^(?:node|deno|bun|tsx|ts-node|python[\d.]*|ruby|perl|php|sh|bash|dash|zsh|ksh|source|\.)$/;
const SHELL = /^(?:(?:ba|da|z|k)?sh|source|\.)$/;
/** Programs that run the command they are given. */
const WRAPPER = /^(?:env|exec|time|nice|npx|command)$/;
/** Options that name a file to run before the script. */
const PRELOAD = /^(?:-r|--require|--import|--loader)$/;
/** Options that something else than a script follows. */
const WITH_VALUE = /^(?:-[WXC]|--conditions|--env-file|-[a-z]*o)$/;
/** Options after which no script comes: code, a module, or tests. */
const NO_SCRIPT = /^(?:-[cemp]|--eval|--print|--test)$/;

/**
 * The scripts a command runs: not the files it gives them, as those are what
 * the team works on. A `cd` is not followed.
 */
export function scriptsOf(command: string): string[] {
  const scripts = new Set<string>();
  for (const part of command.split(/[;|&()\n]+/)) {
    const words = (part.match(/"[^"]*"|'[^']*'|[^\s"']+/g) ?? []).map(word =>
      word.replace(/^(["'])(.*)\1$/, '$2')
    );
    while (
      words.length > 0 &&
      (/^\w+=/.test(words[0]!) || WRAPPER.test(words[0]!))
    ) {
      const wraps = !words.shift()!.includes('=');
      while (wraps && words[0]?.startsWith('-') === true) words.shift();
    }
    const program = words.shift();
    if (program === undefined) continue;
    const name = path.posix.basename(program);
    if (INTERPRETER.test(name)) {
      // `-e` stops a shell at an error, and gives the others code to run
      const none = SHELL.test(name) ? /^-c$/ : NO_SCRIPT;
      for (const script of given(words, none)) scripts.add(script);
    } else if (program.includes('/')) {
      scripts.add(program);
    }
  }
  // Packages are installed again and again
  return [...scripts].filter(s => !/(?:^|\/)node_modules\//.test(s));
}

/** The scripts among what an interpreter is given. */
function given(words: string[], none: RegExp): string[] {
  const scripts: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    if (none.test(word)) break;
    if (PRELOAD.test(word)) {
      const file = words[++i];
      if (file !== undefined) scripts.push(file);
    } else if (WITH_VALUE.test(word)) {
      i++;
    } else if (!word.startsWith('-') && word !== 'run') {
      return [...scripts, word];
    }
  }
  return scripts;
}

/** Unset for what is no file of the project, or is gone. */
function hashOf(root: string, file: string): string | undefined {
  try {
    const real = resolveInside(root, file, { mustExist: true });
    const bytes = readBytesGuarded(root, real, undefined);
    return createHash('sha256').update(bytes).digest('hex');
  } catch {
    return undefined;
  }
}
