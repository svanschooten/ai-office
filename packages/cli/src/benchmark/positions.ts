/** What each position did in a project, and what it worked with. */
import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'yaml';
import {
  guidanceHash,
  type PositionRun,
  type PositionSetup,
} from '@svanschooten/ai-office-core/benchmarks';
import { packageRoot } from '@svanschooten/ai-office-core/config/defaults';
import { parseLessons } from '@svanschooten/ai-office-core/config/lessons';
import type { OfficeEvent } from '@svanschooten/ai-office-core/events';
import { matching } from './office';

const SHIPPED = packageRoot();

/** The CEO has no worker id. */
export const CEO = 'ceo';

/** Each worker's position, by its id, terminated workers' too. */
function hired(events: OfficeEvent[]): Map<string, string> {
  return new Map(
    matching(events, 'worker.hired').flatMap(event =>
      event.workerId === undefined
        ? []
        : [[event.workerId, (event.data as { position: string }).position]]
    )
  );
}

/** What was spent on each worker and on the CEO, by worker id or `ceo`. */
export type Costs = ReadonlyMap<string, number>;

/** By position, in the order they came to work. */
export function positionsOf(
  events: OfficeEvent[],
  costs?: Costs
): PositionRun[] {
  const workers = hired(events);
  const runs = new Map<string, PositionRun>();
  /** The numbers of whoever it was; undefined for the user and the office. */
  const of = (id: string | undefined): PositionRun | undefined => {
    const position = id === CEO ? CEO : workers.get(id ?? '');
    if (position === undefined) return undefined;
    let own = runs.get(position);
    if (own === undefined) {
      own = {
        position,
        workers: Math.max(
          1,
          [...workers.values()].filter(p => p === position).length
        ),
        turns: { total: 0, failed: 0, cutShort: 0 },
        tokens: { input: 0, cached: 0, output: 0 },
        modelSeconds: 0,
        ...(costs === undefined ? {} : { cost: 0 }),
        toolCalls: { total: 0, failed: 0 },
        tools: {},
        tasks: { done: 0, sentBack: 0, blocked: 0 },
      };
      runs.set(position, own);
    }
    return own;
  };
  const by = ({ actor, workerId }: OfficeEvent) =>
    of(actor === CEO ? CEO : (workerId ?? undefined));

  const owners = new Map<string, string | undefined>();
  const done = new Map<string, string | undefined>();
  for (const event of events) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each case knows its event
    const data = event.data as any;
    switch (event.type) {
      case 'llm.call': {
        const own = by(event);
        if (own === undefined) break;
        own.tokens.input += data.inputTokens ?? 0;
        own.tokens.cached += data.cachedTokens ?? 0;
        own.tokens.output += data.outputTokens ?? 0;
        own.modelSeconds += data.durationMs / 1000;
        break;
      }
      case 'tool.call': {
        const own = by(event);
        if (own === undefined) break;
        const tool = (own.tools[toolId(data.tool)] ??= { total: 0, failed: 0 });
        for (const calls of [own.toolCalls, tool]) {
          calls.total++;
          if (data.ok === false) calls.failed++;
        }
        break;
      }
      case 'turn.finished': {
        const own = by(event);
        if (own === undefined) break;
        own.turns.total++;
        if (data.ok === false) own.turns.failed++;
        if (data.cutShort === true) own.turns.cutShort++;
        break;
      }
      case 'task.created':
        owners.set(data.taskId, data.owner);
        break;
      case 'task.updated': {
        // Given to someone else, it was the work of the one before
        const before = owners.get(data.taskId) ?? data.owner;
        const again = data.to === 'ready' || data.to === 'todo';
        if (data.from === 'review' && again) {
          const own = of(before);
          if (own !== undefined) own.tasks.sentBack++;
        }
        if (data.to === 'blocked' && data.from !== 'blocked') {
          const own = of(data.owner);
          if (own !== undefined) own.tasks.blocked++;
        }
        owners.set(data.taskId, data.owner);
        // Where it ended: a task can be opened again
        if (data.to === 'done') done.set(data.taskId, data.owner);
        else done.delete(data.taskId);
        break;
      }
      case 'task.checks': {
        const own = data.sentBack === true ? of(data.owner) : undefined;
        if (own !== undefined) own.tasks.sentBack++;
        break;
      }
    }
  }
  for (const owner of done.values()) {
    const own = of(owner);
    if (own !== undefined) own.tasks.done++;
  }
  for (const [id, cost] of costs ?? []) {
    const own = of(id);
    if (own !== undefined) own.cost = (own.cost ?? 0) + cost;
  }
  return [...runs.values()].map(own => ({
    ...own,
    modelSeconds: round(own.modelSeconds, 1),
    ...(own.cost === undefined ? {} : { cost: round(own.cost, 6) }),
  }));
}

/** A tool's name as a result may hold it: those of MCP servers can be anything. */
const toolId = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .slice(0, 64) || 'other';

const round = (n: number, digits: number) => Number(n.toFixed(digits));

/** The workers of an office that may have cost something. */
export const workerIds = (events: OfficeEvent[]) => [...hired(events).keys()];

type Template = Record<string, unknown>;

/** The files of a folder by the id in them, as the office reads them: of two with one id, the last by name counts. */
function byId(
  dir: string,
  pattern: RegExp,
  idIn: (text: string) => unknown
): Map<string, string> {
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
  return new Map(
    names
      .filter(name => pattern.test(name) && !name.startsWith('.'))
      .map(name => path.join(dir, name))
      .filter(file => fs.statSync(file).isFile())
      .map(file => {
        const id = idIn(fs.readFileSync(file, 'utf8'));
        return [typeof id === 'string' ? id : path.parse(file).name, file];
      })
  );
}

/** The position templates in an office's or the package's folder, by their id. */
export function positionFiles(home: string): Map<string, string> {
  const dir = path.join(home, 'positions');
  const files = byId(
    dir,
    /\.ya?ml$/,
    text => (yaml.parse(text) as Template | null)?.['id']
  );
  // The CEO's is found by its name, and no other can be the CEO
  const ceo = path.join(dir, `${CEO}.yaml`);
  files.delete(CEO);
  if (fs.existsSync(ceo)) files.set(CEO, ceo);
  return files;
}

const playbookFiles = (home: string): Map<string, string> =>
  byId(
    path.join(home, 'playbooks'),
    /\.md$/,
    text => /^---\r?\n(?:.*\r?\n)*?id: *['"]?([\w-]+)/.exec(text)?.[1]
  );

/** What of an office is its own, beside its templates, for a position. */
function changesOf(
  position: string,
  template: Template,
  home: string,
  shipped: string
): { kind: Change; text: string }[] {
  const textOf = (file: string | undefined): string | undefined =>
    file !== undefined && fs.existsSync(file)
      ? fs.readFileSync(file, 'utf8')
      : undefined;
  /** What `mine` says, unless the office comes with the same. */
  const changed = (mine?: string, original?: string): string | undefined => {
    const text = textOf(mine);
    return text === textOf(original) ? undefined : text;
  };
  const own = (file: string) =>
    changed(path.join(home, file), path.join(shipped, file));
  const mine = playbookFiles(home);
  const theirs = playbookFiles(shipped);
  const playbooks = ((template['playbooks'] ?? []) as string[])
    .map(id => changed(mine.get(id), theirs.get(id)))
    .filter(text => text !== undefined);
  const lessons = parseLessons(own('playbooks/lessons.md') ?? '')
    .filter(lesson => lesson.position === position)
    .map(({ text }) => text);
  const folder = path.join(home, 'templates/messages');
  const messages = (fs.existsSync(folder) ? fs.readdirSync(folder).sort() : [])
    .filter(name => name.endsWith('.md'))
    .flatMap(name => {
      const text = own(`templates/messages/${name}`);
      return text === undefined ? [] : [`${name}\n${text}`];
    });
  return (
    [
      ['playbooks', playbooks],
      ['lessons', lessons],
      ['messages', messages],
    ] as const
  )
    .filter(([, texts]) => texts.length > 0)
    .map(([kind, texts]) => ({ kind, text: texts.join('\0') }));
}

type Change = NonNullable<PositionSetup['changes']>[number];

/**
 * What these positions worked with, in the office of this home folder: its own
 * files are used before the ones that come with it. Without a home, as in a
 * base run, those are all there is.
 */
export function setupsOf(
  positions: readonly string[],
  own: string | undefined,
  shipped = SHIPPED
): PositionSetup[] {
  const home = own ?? shipped;
  const files = { own: positionFiles(home), shipped: positionFiles(shipped) };
  const read = (
    from: keyof typeof files,
    position: string
  ): Template | undefined => {
    const file = files[from].get(position);
    return file === undefined
      ? undefined
      : (yaml.parse(fs.readFileSync(file, 'utf8')) as Template);
  };
  const ceo = read('own', CEO) ?? read('shipped', CEO);
  // In an office from before 0.9.0, what its shipped positions still run on
  const config = path.join(home, 'config/config.yaml');
  const kept = fs.existsSync(config)
    ? (
        yaml.parse(fs.readFileSync(config, 'utf8')) as {
          kept_models?: Record<string, { model?: string }>;
        } | null
      )?.kept_models
    : undefined;
  return positions.flatMap(position => {
    const original = read('shipped', position);
    const used = read('own', position) ?? original;
    if (used === undefined) return [];
    const hash = guidanceHash(used);
    const same = original !== undefined && guidanceHash(original) === hash;
    const changes = changesOf(position, used, home, shipped);
    return [
      {
        position,
        model: String(
          used['default_model'] ??
            used['model'] ??
            (files.own.has(position)
              ? undefined
              : kept?.['positions']?.model) ??
            ceo?.['model'] ??
            kept?.['ceo']?.model
        ),
        template: same ? 'shipped' : 'changed',
        ...(changes.length === 0
          ? { hash }
          : {
              changes: changes.map(({ kind }) => kind),
              hash: guidanceHash({ hash, changes }),
            }),
      },
    ];
  });
}
