/** Where the text of a project may go: a rule for its model calls (ADR-036). */

export const TEXT_RULES = ['anywhere', 'private', 'local'] as const;

/**
 * `private`: models on this computer or network, and those the user marked
 * private. `local`: only the first.
 */
export type TextRule = (typeof TEXT_RULES)[number];

export type ModelPlace = 'local' | 'private' | 'other';

export const mayGoTo = (rule: TextRule, place: ModelPlace): boolean =>
  rule === 'anywhere' ||
  place === 'local' ||
  (rule === 'private' && place === 'private');

/** What the rule allows, after "its text may go to". */
export const TEXT_RULE_WORDS: Readonly<Record<TextRule, string>> = {
  anywhere: 'any model',
  private:
    'models on your computer or network, and models you marked private, only',
  local: 'models on your computer or network only',
};
