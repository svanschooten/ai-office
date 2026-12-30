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
  private allowed = new Set<string>();
  private state: Pick<OfficeStateRepository, 'get' | 'set'> | undefined;

  /** Without it nothing is allowed. */
  async load(state: Pick<OfficeStateRepository, 'get' | 'set'>): Promise<void> {
    this.state = state;
    this.allowed = new Set(JSON.parse((await state.get(KEY)) ?? '[]'));
  }

  has(version: string | undefined): boolean {
    return version !== undefined && this.allowed.has(version);
  }

  async allow(version: string): Promise<void> {
    if (this.allowed.has(version)) return;
    await this.state?.set(KEY, JSON.stringify([...this.allowed, version]));
    this.allowed.add(version);
  }

  /** Whether a template asks for it without a yes. */
  waiting({ config, version }: Pick<Template, 'config' | 'version'>): boolean {
    return sandboxOf(config).network === 'own_network' && !this.has(version);
  }
}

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
