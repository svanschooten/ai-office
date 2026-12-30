/** A tool of a connection: its version, its name for a model, and its state. */
import { createHash } from 'node:crypto';
import type {
  ConnectionTool,
  ToolDefinition,
} from '@svanschooten/ai-office-core/connections';
import { canonicalJson } from '@svanschooten/ai-office-core/events';
import type { ToolRecord } from '../store/repositories/connections';

/** Most of a tool's name that every provider takes. */
const MAX_TOOL_ID = 64;

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

export const versionOf = (tool: ToolDefinition): string =>
  hash(canonicalJson(tool)).slice(0, 16);

/** A name every provider takes; one that had to change gets a mark of its own. */
export function toolIdOf(connection: string, tool: string): string {
  const id = `${connection}__${tool}`;
  if (id.length <= MAX_TOOL_ID && /^[A-Za-z0-9_-]+$/.test(id)) return id;
  const plain = id.replace(/[^A-Za-z0-9_-]/g, '_');
  return `${plain.slice(0, MAX_TOOL_ID - 9)}_${hash(id).slice(0, 8)}`;
}

/** Whether a tool asks: as the user said, else unless it says it only reads. */
export const asks = (ask: boolean | undefined, { claim }: ToolDefinition) =>
  ask ?? claim !== 'reads';

/** A tool as the user sees it, with what became of what they agreed to. */
export function toTool({
  offered,
  agreed,
  enabled,
  ask,
}: ToolRecord): ConnectionTool {
  const now = offered ?? agreed!;
  const version = versionOf(now);
  const same = agreed !== undefined && versionOf(agreed) === version;
  return {
    ...now,
    version,
    ask: asks(ask, now),
    state:
      offered === undefined
        ? 'gone'
        : agreed === undefined
          ? 'new'
          : !same
            ? 'changed'
            : enabled
              ? 'on'
              : 'off',
    ...(agreed === undefined || same ? {} : { agreed }),
  };
}
