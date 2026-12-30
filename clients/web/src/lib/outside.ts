/** What a project has from outside: its connections and the web. Pure. */
import type { Outgoing, ProjectConnections } from '@svanschooten/ai-office-contract';
import type { TextRule } from './text-rule';

export type Grant = ProjectConnections['connections'][number];

export interface Outside {
  connections: Grant[];
  web: boolean;
}

/** Without `positions` all workers have it; an empty list is a choice not yet made. */
export const copyGrant = ({ connection, positions }: Grant): Grant => ({ connection, ...(positions === undefined ? {} : { positions: [...positions] }) });
export const copyOutside = ({ connections, web }: Outside): Outside => ({ connections: connections.map(copyGrant), web });

export const unfinished = (grants: readonly Grant[]): boolean => grants.some(g => g.positions?.length === 0);
export const UNFINISHED = 'Choose at least one position, or give it to all workers.';

/** As text that doesn't depend on any order. */
const keyOf = (grants: readonly Grant[]) =>
  JSON.stringify(grants.map(g => [g.connection, g.positions === undefined ? null : [...g.positions].sort()]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));

export const sameGrants = (a: readonly Grant[], b: readonly Grant[]): boolean => keyOf(a) === keyOf(b);
export const sameOutside = (a: Outside, b: Outside): boolean => a.web === b.web && sameGrants(a.connections, b.connections);

/** What a start sends: nothing where it is the usual. */
export const startOutside = ({ connections, web, textRule = '' }: Outside & { textRule?: TextRule | '' }): { connections?: Grant[]; web?: false; textRule?: TextRule } => ({
  ...(connections.length === 0 ? {} : { connections: connections.map(copyGrant) }),
  ...(web ? {} : { web: false }),
  ...(textRule === '' ? {} : { textRule }),
});

export const describeGrants = (grants: readonly Grant[]): string =>
  grants.map(g => `${g.connection} (${g.positions === undefined ? 'all workers' : g.positions.join(', ')})`).join('; ');

export const KINDS: Record<Outgoing['kind'], string> = { call: 'Used a connection', browse: 'Opened a web page', search: 'Searched the web' };
