/**
 * What to say of a backend that a setting names but `backends.yaml` doesn't
 * have. The commands that change backends go through the office, so a message
 * about an office that can't start names the files instead.
 */
import * as path from 'path';
import {
  ceoFile,
  type OfficeConfig,
} from '@svanschooten/ai-office-core/config';
import { packageRoot } from '@svanschooten/ai-office-core/config/defaults';
import { ConfigurationError } from '@svanschooten/ai-office-core/errors';
import { Logger } from '@svanschooten/ai-office-core/logger';

/** The settings that name backend `id`, as the user finds them. */
export function namedBy(config: OfficeConfig, id: string): string[] {
  const { global, ceo, positions } = config;
  const named = [
    ['default_backend', global.default_backend],
    ['context.summary_backend', global.context.summary_backend],
    ['lessons.backend', global.lessons.backend],
    ['memory.backend', global.memory.backend],
  ]
    .filter(([, backend]) => backend === id)
    .map(([setting]) => `${setting} in config.yaml`);
  if (ceo.backend === id) named.push('backend in ceo.yaml');
  const files = positions
    .templates()
    .filter(t => t.config.default_backend === id)
    .map(t => path.basename(t.file));
  if (files.length > 0) {
    named.push(
      `default_backend in ${files.length === 1 ? files[0] : `${files.length} positions`}`
    );
  }
  return named;
}

/** For the CEO's, without which the office can't start. */
function cannotStart({ paths, ...config }: OfficeConfig): string {
  const id = config.ceo.backend;
  const ids = config.backends.ids();
  const own = path.join(paths.positionsDir, 'ceo.yaml');
  const current = ceoFile(paths);
  return [
    `The office can't start: its CEO uses the backend "${id}", which isn't set up.`,
    ids.length === 0
      ? `There is no backend in ${paths.backendsFile}.`
      : `Set up in ${paths.backendsFile}: ${ids.join(', ')}.`,
    ids.length === 0
      ? 'To fix it, then start again:'
      : 'To fix it, do one of these, then start again:',
    `- Put "${id}" back in that file. ${path.join(packageRoot(), 'config', 'backends.yaml')} has examples.`,
    ...(ids.length === 0
      ? []
      : [
          `- Give the CEO another one: set backend and model in ${own}.${current === own ? '' : ` That file isn't there yet: copy it from ${current}.`}`,
        ]),
  ].join('\n');
}

/**
 * Before the office starts. Only the CEO's backend stops it; the others fail
 * when something uses them, and by then the commands work.
 */
export function checkNamedBackends(config: OfficeConfig): void {
  const { global, ceo, positions, backends } = config;
  const ids = backends.ids();
  if (!ids.includes(ceo.backend)) {
    throw new ConfigurationError(cannotStart(config));
  }
  const named = new Set([
    global.default_backend,
    global.context.summary_backend,
    global.lessons.backend,
    global.memory.backend,
    ...positions.templates().map(t => t.config.default_backend),
  ]);
  for (const id of named) {
    if (id === undefined || id === '' || ids.includes(id)) continue;
    Logger.warn(
      `The backend "${id}" isn't set up, so what uses it will fail. It is named by ${namedBy(config, id).join(', ')}. Add it with 'ai-office backend add ${id} --type <type>', or name another one there.`
    );
  }
}
