/**
 * What still names a backend, so that removing it can't leave an agent or a
 * setting pointing at nothing (ADR-027).
 */

import type { GlobalConfig } from '@ai-office/core/config';
import type { Template } from '@ai-office/core/config/positions';

/** One thing that uses a backend, as an API error detail shows it. */
export interface BackendUse {
  /** `ceo`, `workers.<id>`, `positions.<id>` or `settings.<key>`. */
  path: string;
  message: string;
}

export interface BackendUserSources {
  /** Hired workers that are not terminated. */
  workers: () => Promise<
    { config: { id: string; name: string; backend: string } }[]
  >;
  /** The CEO's backend, as it runs. */
  ceoBackend: () => string;
  /** The effective templates of the office, then of each project. */
  templates: (projectRoot?: string) => Template[];
  projectRoots: () => string[];
  settings: () => Pick<GlobalConfig, 'default_backend' | 'context'>;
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
  return uses;
}
