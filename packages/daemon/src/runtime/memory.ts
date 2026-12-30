/**
 * The facts the office remembers of the user (ADR-034). They are in its
 * database, not in its settings: nothing that copies settings, such as a
 * benchmark, takes them along.
 */
import {
  ConflictError,
  errorMessage,
  NotFoundError,
  ValidationError,
} from '@svanschooten/ai-office-core/errors';
import type { EventSink } from '@svanschooten/ai-office-core/events';
import {
  MAX_FACT_CHARS,
  MAX_FACTS,
  memoryBrief,
  type MemoryFact,
  type MemoryProposal,
  type MemoryService,
} from '@svanschooten/ai-office-core/memory';
import type { Project } from '@svanschooten/ai-office-core/types';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type { OfficeDatabase } from '../store/office-database';
import { resolveNotices } from './user-notices';

/** On the one notice in the inbox about proposals that wait. */
export const MEMORY_NOTICE = { memoryProposals: 'waiting' };

/** Of what the user typed at once: a page they pasted is not about them. */
const MAX_HEARD_CHARS = 2000;

export class OfficeMemory implements MemoryService {
  constructor(
    private readonly database: Pick<OfficeDatabase, 'memory' | 'messages'>,
    private readonly events: EventSink,
    private readonly options: {
      project: (id: string) => Project | undefined;
      /** Whether the user wants facts proposed (`memory.propose`). */
      proposes: () => boolean;
    }
  ) {}

  get proposes(): boolean {
    return this.options.proposes();
  }

  private get facts() {
    return this.database.memory;
  }

  list(): Promise<MemoryFact[]> {
    return this.facts.list();
  }

  async add(text: string): Promise<MemoryFact> {
    const line = await this.checked(text);
    const fact = await this.facts.add(line, MAX_FACTS);
    if (fact === undefined) throw full();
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

  async hear(projectId: string, text: string): Promise<void> {
    const project = this.options.project(projectId);
    if (!this.options.proposes() || project === undefined) return;
    if (project.withoutMemory === true || text.trim() === '') return;
    try {
      await this.facts.hear(projectId, text.trim().slice(0, MAX_HEARD_CHARS));
    } catch (error) {
      // What they typed has done its work; only a proposal is missed
      Logger.warn('Could not keep what the user typed, for its memory', {
        projectId,
        error: errorMessage(error),
      });
    }
  }

  /** Erase what was typed and no facts will be drafted from. */
  async tidy(): Promise<void> {
    await this.facts.forgetWords(this.options.proposes() ? 'left out' : 'all');
  }

  /** Erase what was typed for a project whose facts can't be drafted. */
  async forget(projectId: string): Promise<void> {
    await this.facts.forgetWords({ projectId });
  }

  proposals(): Promise<MemoryProposal[]> {
    return this.facts.proposals();
  }

  async approve(id: string, text?: string): Promise<MemoryFact> {
    const drafted = (await this.facts.proposals()).find(p => p.id === id);
    if (drafted === undefined) throw new NotFoundError('Proposal', id);
    const line = await this.checked(text ?? drafted.text);
    const fact = await this.facts.approve(id, line, MAX_FACTS);
    if (fact === undefined) throw new NotFoundError('Proposal', id);
    if (fact === 'full') throw full();
    await this.changed('added', fact.id);
    await this.settled();
    return fact;
  }

  async reject(id: string): Promise<void> {
    if (!(await this.facts.reject(id))) throw new NotFoundError('Proposal', id);
    await this.events.emit({
      type: 'memory.rejected',
      actor: 'user',
      data: { proposalId: id },
    });
    await this.settled();
  }

  /** The inbox tells of proposals until none waits. */
  private async settled(): Promise<void> {
    if ((await this.facts.proposals()).length > 0) return;
    await resolveNotices(this.database.messages, 'memoryProposals');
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

const full = () =>
  new ConflictError(
    `The office remembers ${MAX_FACTS} facts already, and no more: every worker reads them all. Remove one, or put two in one`
  );
