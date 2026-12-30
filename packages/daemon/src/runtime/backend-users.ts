/**
 * What still names a backend, so that removing it can't leave an agent or a
 * setting pointing at nothing (ADR-027).
 */

import type { GlobalConfig } from '@svanschooten/ai-office-core/config';
import type { Template } from '@svanschooten/ai-office-core/config/positions';

/** One thing that uses a backend, as an API error detail shows it. */
export interface BackendUse {
  /**
   * `ceo`, `workers.<id>`, `teams.<id>.slots.<slot>`, `positions.<id>` or
   * `settings.<key>`.
   */
  path: string;
  message: string;
}

export interface BackendUserSources {
  /** Hired workers that are not terminated. */
  workers: () => Promise<
    { config: { id: string; name: string; backend: string } }[]
  >;
  /** Teams not hired yet: proposed, or approved and being hired. */
  teams: () => Promise<
    {
      id: string;
      projectId: string;
      slots: { slot_id: string; backend: string }[];
    }[]
  >;
  /** The CEO's backend, as it runs. */
  ceoBackend: () => string;
  /** The effective templates of the office, then of each project. */
  templates: (projectRoot?: string) => Template[];
  projectRoots: () => string[];
  settings: () => Pick<
    GlobalConfig,
    'default_backend' | 'context' | 'lessons' | 'memory'
  >;
}

/** Everything that names backend `id`; empty when it can go. */
export async function backendUsers(
  id: string,
  sources: BackendUserSources
): Promise<BackendUse[]> {
  const uses: BackendUse[] = [];
  if (sources.ceoBackend() === id) {
    uses.push({ path: 'ceo', message: 'The CEO uses it' });
  }
  for (const { config } of await sources.workers()) {
    if (config.backend === id) {
      uses.push({
        path: `workers.${config.id}`,
        message: `${config.name} uses it`,
      });
    }
  }
  // A slot hires on its backend once the team is approved
  for (const team of await sources.teams()) {
    for (const slot of team.slots) {
      if (slot.backend !== id) continue;
      uses.push({
        path: `teams.${team.id}.slots.${slot.slot_id}`,
        message: `Slot ${slot.slot_id} of the team for project ${team.projectId} hires on it`,
      });
    }
  }
  const seen = new Set<string>();
  for (const root of [undefined, ...sources.projectRoots()]) {
    for (const template of sources.templates(root)) {
      if (template.config.default_backend !== id) continue;
      if (seen.has(template.file)) continue;
      seen.add(template.file);
      uses.push({
        path: `positions.${template.config.id}`,
        message: `The ${template.level} template ${template.config.id} (${template.file}) defaults to it`,
      });
    }
  }
  const settings = sources.settings();
  if (settings.default_backend === id) {
    uses.push({
      path: 'settings.default_backend',
      message: 'It is the office default (default_backend in config.yaml)',
    });
  }
  if (settings.context?.summary_backend === id) {
    uses.push({
      path: 'settings.context.summary_backend',
      message:
        'It makes conversation summaries (context.summary_backend in config.yaml)',
    });
  }
  if (settings.lessons?.backend === id) {
    uses.push({
      path: 'settings.lessons.backend',
      message: 'It drafts lessons (lessons.backend in config.yaml)',
    });
  }
  if (settings.memory?.backend === id) {
    uses.push({
      path: 'settings.memory.backend',
      message:
        'It drafts what to remember of you (memory.backend in config.yaml)',
    });
  }
  return uses;
}
