/**
 * What the settings of a backup do that those of now don't, for the user to
 * see before a restore (ADR-037), beside `risksOf` and `serverRisks`. Which
 * settings are kept, named or harmless is listed in `restore.test.ts`.
 */
import type { GlobalConfig } from '@svanschooten/ai-office-core/config';
import { SEARCH_SERVICES } from '@svanschooten/ai-office-core/config/web-search';
import {
  TEXT_RULE_WORDS,
  withinRule,
} from '@svanschooten/ai-office-core/text-rule';
import type { Risk } from '../settings-guard';

export function restoredRisks(was: GlobalConfig, is: GlobalConfig): Risk[] {
  const risks: Risk[] = [];
  const add = (path: string, message: string) => risks.push({ path, message });

  const { service } = is.web.search;
  if (service !== undefined && service !== was.web.search.service) {
    add(
      'web.search.service',
      `Web searches of workers go to ${SEARCH_SERVICES[service].name}.`
    );
  }
  const open = was.web.denylist.filter(h => !is.web.denylist.includes(h));
  if (open.length > 0) {
    add(
      'web.denylist',
      `Workers may open pages of ${open.join(', ')}, which you blocked.`
    );
  }
  const [only, before] = [is.web.allowlist, was.web.allowlist];
  if (
    before.length > 0 &&
    (only.length === 0 || only.some(host => !before.includes(host)))
  ) {
    add(
      'web.allowlist',
      only.length === 0
        ? 'Workers may open pages of any website, not only of those you listed.'
        : `Workers may also open pages of ${only.filter(host => !before.includes(host)).join(', ')}.`
    );
  }
  if (was.execution.quad9 && !is.execution.quad9) {
    add(
      'execution.quad9',
      'Code that may reach the internet looks up names at the name server of this computer, also those of devices in your house.'
    );
  }
  if (is.embedding_model !== was.embedding_model) {
    add(
      'embedding_model',
      `This machine downloads the model ${is.embedding_model} for finding documents, and runs it outside the sandbox. Only use one you trust.`
    );
  }
  const rule = is.privacy.text_rule;
  if (!withinRule(rule, was.privacy.text_rule)) {
    add(
      'privacy.text_rule',
      `The text of new projects may go to ${TEXT_RULE_WORDS[rule]}.`
    );
  }
  const higher = (['project', 'job', 'daily'] as const).filter(which =>
    (['tokens', 'cost'] as const).some(
      unit =>
        (was.budgets[which]?.[unit] ?? Infinity) <
        (is.budgets[which]?.[unit] ?? Infinity)
    )
  );
  if (higher.length > 0) {
    add(
      'budgets',
      `More may be spent than now, by the limits for: ${higher.join(', ')}.`
    );
  }
  return risks;
}
