/**
 * Team proposals as slots: made from the analysis, changed by the user's
 * operations and checked before hiring.
 */

import {
  UnprocessableError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import {
  PM_TEMPLATE_ID,
  PositionRole,
  roleOf,
} from '@svanschooten/ai-office-core/roles';
import type {
  ProposalOperation,
  ProposalState,
  TeamSlot,
} from '@svanschooten/ai-office-core/team-proposal';
import type {
  PositionCatalog,
  Template,
} from '@svanschooten/ai-office-core/config/positions';
import { parseTemplate } from '@svanschooten/ai-office-core/config/template-validation';
import { templateVersion } from '@svanschooten/ai-office-core/config/positions';
import { canOwnPlan } from './team';
import type { TeamCompositionMember } from './types';

/** Variables the office sets itself. */
const RESERVED_VARIABLES = ['lead', 'workstream'];

export interface ProposalContext {
  positions: PositionCatalog;
  projectRoot: string;
  /** Used when a template names none. */
  defaults: { backend: string; model: string };
  /** Throws when the backend isn't configured. */
  checkModel: (backend: string, model: string) => void;
}

/** One slot per hire of a team composition, managers first. */
export function slotsOf(
  composition: readonly TeamCompositionMember[],
  context: Pick<ProposalContext, 'positions' | 'projectRoot' | 'defaults'>
): TeamSlot[] {
  const slots: TeamSlot[] = [];
  for (const member of composition) {
    const template = context.positions.find(
      member.position_id,
      context.projectRoot
    );
    const role: PositionRole =
      member.role ?? (template ? roleOf(template.config) : 'worker');
    for (let i = 0; i < (member.count || 1); i++) {
      slots.push({
        slot_id: nextSlotId(slots, role, member.position_id),
        role,
        template_id: member.position_id,
        template_version: template?.version ?? '',
        variables: {},
        backend: or(template?.config.default_backend, context.defaults.backend),
        model: or(template?.config.default_model, context.defaults.model),
        reason: member.reason,
      });
    }
  }
  return slots;
}

function nextSlotId(
  slots: readonly TeamSlot[],
  role: PositionRole,
  templateId: string
): string {
  const prefix = role === 'project_manager' ? 'pm' : templateId;
  const used = new Set(slots.map(s => s.slot_id));
  let n = 1;
  while (used.has(`${prefix}-${n}`)) n++;
  return `${prefix}-${n}`;
}

/**
 * Every slot holds an existing, valid template of its role, a manager can own
 * the plan and there is at least one.
 */
export function validateSlots(
  slots: readonly TeamSlot[],
  lookup: (templateId: string, slot?: TeamSlot) => Template | undefined
): void {
  for (const slot of slots) {
    const template = lookup(slot.template_id, slot);
    if (template === undefined) {
      throw new UnprocessableError(
        `Slot ${slot.slot_id}: there is no template "${slot.template_id}"`
      );
    }
    checkRole(slot.slot_id, slot.role, template);
  }
  if (!slots.some(s => s.role === 'project_manager')) {
    throw new UnprocessableError(
      'Every team needs a project manager: the last manager slot can not be removed'
    );
  }
}

function checkRole(slot: string, role: PositionRole, template: Template): void {
  const id = template.config.id;
  if (roleOf(template.config) !== role) {
    throw new UnprocessableError(
      `Slot ${slot} is a ${role} slot, but "${id}" is a ${roleOf(template.config)} template`
    );
  }
  if (role === 'project_manager' && !canOwnPlan(template.config)) {
    throw new UnprocessableError(
      `The project manager template "${id}" must allow manage_project_doc and submit_plan`
    );
  }
}

/** The result of some operations on a proposal. */
export interface ProposalChange {
  state: ProposalState;
  /** Custom templates to save in the project. */
  templates: string[];
}

/** Apply every operation to a copy; throws when any of them can't be done. */
export function applyOperations(
  current: ProposalState,
  operations: readonly ProposalOperation[],
  context: ProposalContext
): ProposalChange {
  const slots = current.slots.map(s => ({
    ...s,
    variables: { ...s.variables },
  }));
  let budget = current.budget;
  const custom = new Map<string, { source: string; template: Template }>();
  const lookup = (id: string) =>
    custom.get(id)?.template ?? context.positions.find(id, context.projectRoot);

  const find = (id: string) => {
    const slot = slots.find(s => s.slot_id === id);
    if (slot === undefined) {
      throw new UnprocessableError(
        `There is no slot "${id}" (slots: ${slots.map(s => s.slot_id).join(', ')})`
      );
    }
    return slot;
  };
  const choose = (choice: {
    template_id?: string | undefined;
    template?: string | undefined;
  }): Template => {
    if (
      (choice.template_id === undefined) ===
      (choice.template === undefined)
    ) {
      throw new UnprocessableError(
        'Name either a template_id or give a custom template'
      );
    }
    if (choice.template !== undefined) {
      const template = customTemplate(choice.template, context);
      custom.set(template.config.id, { source: choice.template, template });
      return template;
    }
    const template = lookup(choice.template_id!);
    if (template === undefined) {
      throw new UnprocessableError(
        `There is no template "${choice.template_id}"`
      );
    }
    return template;
  };
  const filled = (
    template: Template
  ): Pick<
    TeamSlot,
    'template_id' | 'template_version' | 'backend' | 'model' | 'variables'
  > => ({
    template_id: template.config.id,
    template_version: template.version,
    backend: or(template.config.default_backend, context.defaults.backend),
    model: or(template.config.default_model, context.defaults.model),
    variables: {},
  });
  const add = (template: Template, reason: string): TeamSlot => {
    const role = roleOf(template.config);
    const slot: TeamSlot = {
      slot_id: nextSlotId(slots, role, template.config.id),
      role,
      reason,
      ...filled(template),
    };
    checkRole(slot.slot_id, role, template);
    // Managers stay together, in front
    const managers = slots.filter(s => s.role === 'project_manager').length;
    if (role === 'project_manager') slots.splice(managers, 0, slot);
    else slots.push(slot);
    return slot;
  };

  for (const operation of operations) {
    switch (operation.op) {
      case 'set_template': {
        const slot = find(operation.slot_id);
        const template = choose(operation);
        checkRole(slot.slot_id, slot.role, template);
        Object.assign(slot, filled(template));
        break;
      }
      case 'set_variables': {
        const slot = find(operation.slot_id);
        const template = lookup(slot.template_id);
        setVariables(slot, template, operation.variables);
        break;
      }
      case 'set_model': {
        const slot = find(operation.slot_id);
        const backend = operation.backend ?? slot.backend;
        const model = operation.model ?? slot.model;
        try {
          context.checkModel(backend, model);
        } catch (error) {
          throw new UnprocessableError(errorMessage(error));
        }
        Object.assign(slot, { backend, model });
        break;
      }
      case 'add_slot': {
        const template = choose(operation);
        const slot = add(template, operation.reason ?? 'Added by the user');
        if (operation.variables !== undefined) {
          setVariables(slot, template, operation.variables);
        }
        break;
      }
      case 'remove_slot': {
        const slot = find(operation.slot_id);
        slots.splice(slots.indexOf(slot), 1);
        if (!slots.some(s => s.role === 'project_manager')) {
          throw new UnprocessableError(
            `Slot ${slot.slot_id} is the last project manager slot; every team needs one`
          );
        }
        break;
      }
      case 'set_pm_count': {
        const managers = () => slots.filter(s => s.role === 'project_manager');
        while (managers().length > operation.count) {
          slots.splice(slots.indexOf(managers().at(-1)!), 1);
        }
        while (managers().length < operation.count) {
          const first = managers()[0];
          const template = lookup(first?.template_id ?? PM_TEMPLATE_ID);
          if (template === undefined) {
            throw new UnprocessableError(
              'There is no project manager template to add'
            );
          }
          add(template, 'Another workstream manager');
        }
        break;
      }
      case 'set_budget':
        budget = { ...budget, ...operation.budget };
        break;
    }
  }
  validateSlots(slots, lookup);
  return {
    state: { slots, budget },
    // Only the ones a slot ended up using
    templates: Array.from(custom.values())
      .filter(({ template }) =>
        slots.some(s => s.template_id === template.config.id)
      )
      .map(c => c.source),
  };
}

/** A custom template, checked, as it will be once saved in the project. */
function customTemplate(source: string, context: ProposalContext): Template {
  let parsed: ReturnType<typeof parseTemplate>;
  try {
    parsed = parseTemplate(source);
  } catch (error) {
    throw new UnprocessableError(
      `The custom template is invalid: ${errorMessage(error)}`
    );
  }
  const version = templateVersion(parsed.config);
  const existing = context.positions.find(
    parsed.config.id,
    context.projectRoot
  );
  // Saved in the project, it would replace that template for every slot
  // and later hire of the project
  if (
    existing !== undefined &&
    !(existing.level === 'project' && existing.version === version)
  ) {
    throw new UnprocessableError(
      `There is already a ${existing.level} template "${parsed.config.id}"; give yours another id`
    );
  }
  return {
    config: parsed.config,
    version,
    level: 'project',
    file: '',
    warnings: parsed.warnings,
  };
}

function setVariables(
  slot: TeamSlot,
  template: Template | undefined,
  values: Record<string, string>
): void {
  const declared = (template?.config.variables ?? [])
    .map(v => v.name)
    .filter(name => !RESERVED_VARIABLES.includes(name));
  const unknown = Object.keys(values).filter(k => !declared.includes(k));
  if (unknown.length > 0) {
    throw new UnprocessableError(
      `Template "${slot.template_id}" has no variable ${unknown.join(', ')} (variables: ${declared.join(', ') || 'none'})`
    );
  }
  slot.variables = { ...slot.variables, ...values };
}

/** A template's setting, or the default when it names none. */
function or(value: string | undefined, fallback: string): string {
  return value === undefined || value === '' ? fallback : value;
}
