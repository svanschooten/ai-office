/**
 * The facts the office remembers of the user (ADR-034). They are in its
 * database, not in its settings: nothing that copies settings, such as a
 * benchmark, takes them along.
 */
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@svanschooten/ai-office-core/errors';
import type { EventSink } from '@svanschooten/ai-office-core/events';
import {
  MAX_FACT_CHARS,
  MAX_FACTS,
  memoryBrief,
  type MemoryFact,
  type MemoryService,
} from '@svanschooten/ai-office-core/memory';
import type { Project } from '@svanschooten/ai-office-core/types';
import type { MemoryRepository } from '../store/repositories/memory';

export class OfficeMemory implements MemoryService {
  constructor(
    private readonly facts: MemoryRepository,
    private readonly events: EventSink
  ) {}

  list(): Promise<MemoryFact[]> {
    return this.facts.list();
  }

  async add(text: string): Promise<MemoryFact> {
    const line = await this.checked(text);
    const fact = await this.facts.add(line, MAX_FACTS);
    if (fact === undefined) {
      throw new ConflictError(
        `The office remembers ${MAX_FACTS} facts already, and no more: every worker reads them all. Remove one, or put two in one`
      );
    }
    await this.changed('added', fact.id);
    return fact;
  }

  async edit(id: string, text: string): Promise<MemoryFact> {
    const fact = await this.facts.edit(id, await this.checked(text, id));
    if (fact === undefined) throw new NotFoundError('Fact', id);
    await this.changed('edited', fact.id);
    return fact;
  }

  async remove(id: string): Promise<void> {
    if (!(await this.facts.remove(id))) throw new NotFoundError('Fact', id);
    await this.changed('removed', id);
  }

  /** What the agents of a project get; empty when it is left out. */
  async briefFor(project: Project | undefined): Promise<string> {
    if (project === undefined || project.withoutMemory === true) return '';
    return memoryBrief(await this.facts.list());
  }

  /** The text as one line; `id` is the fact it is for, if there is one. */
  private async checked(text: string, id?: string): Promise<string> {
    const line = text.replace(/\s+/g, ' ').trim();
    if (line === '') throw new ValidationError('text', 'must say something');
    if (line.length > MAX_FACT_CHARS) {
      throw new ValidationError(
        'text',
        `can be ${MAX_FACT_CHARS} characters at most, and this is ${line.length}`
      );
    }
    const same = (await this.facts.list()).find(
      fact => fact.id !== id && fact.text.toLowerCase() === line.toLowerCase()
    );
    if (same !== undefined) {
      throw new ConflictError(`The office remembers that already: ${same.id}`);
    }
    return line;
  }

  /** Without its text: what is removed is not kept in the log. */
  private changed(action: 'added' | 'edited' | 'removed', factId: string) {
    return this.events.emit({
      type: 'memory.changed',
      actor: 'user',
      data: { action, factId },
    });
  }
}
