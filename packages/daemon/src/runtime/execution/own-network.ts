import {
  sandboxOf,
  type Template,
} from '@svanschooten/ai-office-core/config/positions';
import { ConfirmationRequiredError } from '@svanschooten/ai-office-core/errors';
import type { OfficeStateRepository } from '../../store/repositories/office-state';
import { failure } from './process';
import type { ExecutionRunner } from './types';

const KEY = 'own_network_allowed';

/** What the user agrees to, as `confirm` names it. */
export const OWN_NETWORK = 'execution.network';

export const OWN_NETWORK_RISK =
  'Code its workers run can reach your own network, such as your router, other computers and, with bwrap, services on this machine. It can send what it finds there, and project files, to the internet.';

/**
 * The position templates the user said may reach their own network, by version:
 * another text needs another yes (ADR-038).
 */
export class OwnNetwork {
  /** Each version, and the position it is of. */
  private allowed = new Map<string, string>();
  private state: Pick<OfficeStateRepository, 'get' | 'set'> | undefined;

  /** Without it nothing is allowed. */
  async load(state: Pick<OfficeStateRepository, 'get' | 'set'>): Promise<void> {
    this.state = state;
    const saved: (string | [string, string])[] = JSON.parse(
      (await state.get(KEY)) ?? '[]'
    );
    // At first only the versions were kept
    this.allowed = new Map(
      saved.map(yes => (typeof yes === 'string' ? [yes, ''] : yes))
    );
  }

  has(version: string | undefined): boolean {
    return version !== undefined && this.allowed.has(version);
  }

  async allow(template: Template, project?: string): Promise<void> {
    const { version } = template;
    if (this.allowed.has(version)) return;
    await this.save(
      new Map(this.allowed).set(version, placeOf(template, project))
    );
  }

  /**
   * Take a yes back: of this template and of its earlier versions, which
   * workers hired before may still have. It counts from their next program.
   */
  async withdraw(template: Template, project?: string): Promise<void> {
    const place = placeOf(template, project);
    await this.save(
      new Map(
        [...this.allowed].filter(
          ([version, of]) => version !== template.version && of !== place
        )
      )
    );
  }

  private async save(allowed: Map<string, string>): Promise<void> {
    await this.state?.set(KEY, JSON.stringify([...allowed]));
    this.allowed = allowed;
  }

  /** Whether a template asks for it without a yes. */
  waiting({ config, version }: Pick<Template, 'config' | 'version'>): boolean {
    return sandboxOf(config).network === 'own_network' && !this.has(version);
  }
}

/** A position of the office, or a project's own by the same id. */
const placeOf = ({ config, level }: Template, project: string | undefined) =>
  level === 'project' ? `${config.id} ${project ?? ''}` : config.id;

/** Throws, saying what it does, unless the user agreed or already had. */
export function requireYes(confirmed: string | undefined): void {
  const agreed = confirmed?.split(',').map(name => name.trim()) ?? [];
  if (agreed.includes(OWN_NETWORK)) return;
  throw new ConfirmationRequiredError(
    'This opens your own network. Read what it does, then confirm it.',
    [{ path: OWN_NETWORK, message: OWN_NETWORK_RISK }]
  );
}

/** Runs nothing that reaches the user's own network until `allowed`. */
export function withYes(
  runner: ExecutionRunner,
  position: string,
  allowed: () => boolean
): ExecutionRunner {
  return {
    kind: runner.kind,
    run: async request =>
      request.network === 'own_network' && !allowed()
        ? failure(
            new Error(
              `Nothing ran: the position ${position} asks to reach the user's own network, and the user has not allowed this version of it. They can with: ai-office position allow-network ${position}, or in the position's settings.`
            )
          )
        : runner.run(request),
  };
}
