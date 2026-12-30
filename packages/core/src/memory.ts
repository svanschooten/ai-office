/**
 * What the office remembers of the user (ADR-034): short facts that they
 * wrote, for every project they don't leave out of it.
 */

/** A fact about the user, such as how they like things done. */
export interface MemoryFact {
  /** `M1`, and on; never given twice. */
  id: string;
  text: string;
  createdAt: string;
  updatedAt: string;
}

/** Every agent of every project gets them all, so they stay few and short. */
export const MAX_FACTS = 20;
export const MAX_FACT_CHARS = 300;

/** What may be done with the memory, by a client. */
export interface MemoryService {
  list(): Promise<MemoryFact[]>;
  add(text: string): Promise<MemoryFact>;
  edit(id: string, text: string): Promise<MemoryFact>;
  remove(id: string): Promise<void>;
}

/** The facts as an agent gets them with its instructions; empty for none. */
export function memoryBrief(facts: readonly MemoryFact[]): string {
  if (facts.length === 0) return '';
  return `
What the user asked the office to remember, for all their projects:
${facts.map(fact => `- ${fact.text}`).join('\n')}

Follow what fits your work here and leave the rest. What the user says about this project goes first. Don't put anything about the user in files, messages to others, web searches or what you send to a service, unless the work asks for it.
`;
}
