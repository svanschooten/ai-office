/**
 * Holds each model call to the rule of its project for where its text may go
 * (ADR-036). Asked where the call is made, so no setting gets around it.
 */
import { placeOf } from '@svanschooten/ai-office-core/config/model-place';
import { UnprocessableError } from '@svanschooten/ai-office-core/errors';
import {
  mayGoTo,
  TEXT_RULE_WORDS,
  type TextRule,
} from '@svanschooten/ai-office-core/text-rule';
import type { Project } from '@svanschooten/ai-office-core/types';

/** A model that may not get the text of a project. */
export class TextRuleError extends UnprocessableError {
  constructor(message: string) {
    super(message);
    this.name = 'TextRuleError';
  }
}

export interface TextRulesDeps {
  project: (id: string) => Pick<Project, 'textRule'> | undefined;
  backend: (id: string) => Parameters<typeof placeOf>[0] | undefined;
  /** Pause a project whose worker was refused its model. */
  hold?: ((projectId: string) => Promise<void>) | undefined;
}

export class TextRules {
  constructor(private readonly deps: TextRulesDeps) {}

  ruleOf(projectId: string | undefined): TextRule {
    if (projectId === undefined) return 'anywhere';
    const project = this.deps.project(projectId);
    // What a deleted one's rule was is not known
    return project === undefined ? 'local' : (project.textRule ?? 'anywhere');
  }

  allows(rule: TextRule, backend: string, model: string): boolean {
    if (rule === 'anywhere') return true;
    const config = this.deps.backend(backend);
    return config !== undefined && mayGoTo(rule, placeOf(config, model));
  }

  mayUse(projectId: string | undefined, backend: string, model: string) {
    return this.allows(this.ruleOf(projectId), backend, model);
  }

  /** Throws when a model may not get the text; `whose` names who calls it. */
  check(rule: TextRule, backend: string, model: string, whose: string): void {
    if (this.allows(rule, backend, model)) return;
    throw new TextRuleError(
      `The project's text may go to ${TEXT_RULE_WORDS[rule]}, and ${whose} is ${model} on ${backend}`
    );
  }

  async hold(projectId: string): Promise<void> {
    await this.deps.hold?.(projectId);
  }
}
