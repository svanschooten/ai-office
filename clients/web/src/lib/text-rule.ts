/** Which models may get the text of a project, in words. Pure. */
import type { Project } from '@svanschooten/ai-office-contract';

export type TextRule = NonNullable<Project['textRule']>;

export const TEXT_RULES: readonly { value: TextRule; label: string }[] = [
  { value: 'anywhere', label: 'Any model' },
  { value: 'private', label: 'Local models, and those marked private' },
  { value: 'local', label: 'Models on your computer or network only' },
];
