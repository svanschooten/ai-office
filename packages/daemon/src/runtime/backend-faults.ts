/**
 * Backends that can't be used until someone fixes them. Their agents get no
 * turns, and the user is told once per backend, not once per agent.
 */
import type { ModelFailure } from './model-errors';

export interface BackendFault {
  backend: string;
  /** Set when only this model is affected. */
  model?: string | undefined;
  failure: ModelFailure;
  since: string;
  /** When the backend was last resumed in this process, if it was. */
  resumedAt?: string | undefined;
}

export class BackendFaults {
  private readonly faults = new Map<string, BackendFault>();
  private readonly resumed = new Map<string, string>();

  /** @param onFault Called when a new fault is found */
  constructor(
    private readonly onFault: (fault: BackendFault) => void = () => undefined
  ) {}

  /** Record a fault. Says nothing when it is known already. */
  report(backend: string, model: string, failure: ModelFailure): void {
    // A missing model leaves the backend's other models usable
    const only = failure.reason === 'model_not_found' ? model : undefined;
    if (this.blocks(backend, only)) return;
    const fault: BackendFault = {
      backend,
      model: only,
      failure,
      since: new Date().toISOString(),
      resumedAt: this.resumed.get(backend),
    };
    this.faults.set(key(backend, only), fault);
    this.onFault(fault);
  }

  /** Whether calls to `model` on `backend` are pointless. */
  blocks(backend: string, model?: string): boolean {
    return (
      this.faults.has(key(backend)) ||
      (model !== undefined && this.faults.has(key(backend, model)))
    );
  }

  /** The backend was fixed: forget its faults. Returns whether it had any. */
  clear(backend: string): boolean {
    let cleared = false;
    for (const [id, fault] of this.faults) {
      if (fault.backend === backend) cleared = this.faults.delete(id);
    }
    if (cleared) this.resumed.set(backend, new Date().toISOString());
    return cleared;
  }

  list(): BackendFault[] {
    return Array.from(this.faults.values());
  }
}

function key(backend: string, model?: string): string {
  return model === undefined ? backend : `${backend}\u0000${model}`;
}
