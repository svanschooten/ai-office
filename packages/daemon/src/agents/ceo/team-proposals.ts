/**
 * A project's team proposal: reading it, changing it before it is approved,
 * and keeping the template versions it shows, so the team is hired from what
 * the user reviewed.
 */
import { opensNetwork } from '@svanschooten/ai-office-core/config/positions';
import {
  AIOfficeError,
  NotFoundError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import {
  InvalidTransition,
  nextProjectState,
} from '@svanschooten/ai-office-core/lifecycle';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { ProjectDocument } from '@svanschooten/ai-office-core/project-document';
import type { Template } from '@svanschooten/ai-office-core/config/positions';
import { templateVersion } from '@svanschooten/ai-office-core/config/positions';
import { parseTemplate } from '@svanschooten/ai-office-core/config/template-validation';
import type {
  ProposalOperation,
  ProposalService,
  ProposalState,
  TeamProposal,
  TeamSlot,
} from '@svanschooten/ai-office-core/team-proposal';
import type {
  Project,
  ProjectBudget,
  ProjectId,
  TeamId,
} from '@svanschooten/ai-office-core/types';
import type { PendingTeam } from '../office';
import type { CeoContext, ProposalSteps } from './context';
import { ProposalContext, applyOperations, slotsOf } from './proposals';
import { withProjectManagers } from './team';

export class TeamProposals implements ProposalService, ProposalSteps {
  /** Template versions of proposals being kept. */
  private remembering: Promise<void> = Promise.resolve();

  constructor(private readonly ctx: CeoContext) {}

  async getTeamProposal(projectId: ProjectId): Promise<TeamProposal> {
    const { project, teamId, team } = this.teamFor(projectId);
    return this.showNetwork(
      project,
      describeProposal(
        projectId,
        teamId,
        team.status,
        this.proposalOf(project, team),
        team.analysis.one_worker
      )
    );
  }

  /**
   * The proposal as shown, saying which slots' positions open the network.
   * `custom` are templates it would save, not on disk yet.
   */
  private async showNetwork(
    project: Project,
    proposal: TeamProposal,
    custom: readonly string[] = []
  ): Promise<TeamProposal> {
    const given = custom.map(source => parseTemplate(source).config);
    const slots = await Promise.all(
      proposal.slots.map(async slot => {
        const config =
          given.find(c => c.id === slot.template_id) ??
          (await this.slotTemplate(slot, project.rootDirectory))?.config;
        return config !== undefined && opensNetwork(config)
          ? { ...slot, network: 'egress' as const }
          : slot;
      })
    );
    return { ...proposal, slots };
  }

  changeTeamProposal(
    projectId: ProjectId,
    operations: readonly ProposalOperation[],
    options: { dryRun?: boolean | undefined } = {}
  ): Promise<TeamProposal> {
    // Not while the team is being hired
    return this.ctx.serialize(() =>
      this.applyProposalChange(projectId, operations, options.dryRun === true)
    );
  }

  async approveTeamProposal(
    projectId: ProjectId,
    options: { budget?: ProjectBudget | undefined } = {}
  ): Promise<void> {
    await this.ctx.hiring.approveTeam(this.teamFor(projectId).teamId, options);
  }

  /** Turn a proposal down; the CEO makes a new one with the reason. */
  rejectTeamProposal(projectId: ProjectId, reason: string): Promise<void> {
    return this.ctx.serialize(async () => {
      this.ctx.requireRunning();
      const { project, teamId, team } = this.teamFor(projectId);
      if (team.status !== 'proposed') {
        throw new InvalidTransition('team', team.status, 'reject');
      }
      nextProjectState(project.status, 'reevaluate');
      await this.ctx.office.lifecycle.team(teamId, team, 'disband', 'user');
      await this.ctx.office.deleteTeam(teamId);
      await this.ctx.events.emit({
        type: 'team.rejected',
        actor: 'user',
        projectId,
        data: { teamId, reason },
      });
      await this.ctx.projects.reEvaluateProject(projectId, undefined, reason);
    });
  }

  /** The slots a new analysis proposes, with project managers added. */
  proposedSlots(
    project: Project,
    analysis: PendingTeam['analysis']
  ): TeamSlot[] {
    const withManagers = analysis.team_composition.some(
      m => m.role !== undefined
    )
      ? analysis.team_composition
      : withProjectManagers(analysis, id =>
          this.ctx.positions.get(id, project.rootDirectory)
        );
    const slots = slotsOf(withManagers, this.proposalContext(project));
    this.rememberTemplates(project, slots);
    return slots;
  }

  /** A team's proposal; one saved before proposals had slots gets them now. */
  proposalOf(project: Project, team: PendingTeam): ProposalState {
    return (
      team.proposal ?? { slots: this.proposedSlots(project, team.analysis) }
    );
  }

  /**
   * The template a slot is hired from: the version the proposal showed, or
   * the current one when that version is not known.
   */
  async slotTemplate(
    slot: Pick<TeamSlot, 'template_id'> &
      Partial<Pick<TeamSlot, 'template_version'>>,
    projectRoot: string
  ): Promise<Template | undefined> {
    const current = this.ctx.positions.find(slot.template_id, projectRoot);
    const wanted = slot.template_version;
    if (wanted === undefined || wanted === '' || current?.version === wanted) {
      return current;
    }
    await this.remembering;
    const kept = await this.ctx.office
      .getDatabase()
      .templateVersions.get(wanted);
    if (kept === undefined) {
      Logger.warn(
        `Template ${slot.template_id} changed since it was proposed; hiring the current version`,
        { wanted, current: current?.version }
      );
      return current;
    }
    return {
      config: kept,
      version: wanted,
      level: current?.level ?? 'project',
      file: current?.file ?? '',
      warnings: [],
    };
  }

  private async applyProposalChange(
    projectId: ProjectId,
    operations: readonly ProposalOperation[],
    dryRun: boolean
  ): Promise<TeamProposal> {
    this.ctx.requireRunning();
    const { project, teamId, team } = this.teamFor(projectId);
    if (team.status !== 'proposed') {
      throw new InvalidTransition('team', team.status, 'change');
    }
    const { state, templates } = applyOperations(
      this.proposalOf(project, team),
      operations,
      this.proposalContext(project)
    );
    const result = describeProposal(
      projectId,
      teamId,
      team.status,
      state,
      team.analysis.one_worker
    );
    if (dryRun) return this.showNetwork(project, result, templates);

    for (const source of templates) {
      this.saveProjectTemplate(source, project);
    }
    team.proposal = state;
    await this.ctx.office.saveTeam(teamId, team);
    this.rememberTemplates(project, state.slots);
    for (const operation of operations) {
      await this.ctx.events.emit({
        type: 'team.overridden',
        actor: 'user',
        projectId,
        data: overrideData(teamId, operation),
      });
    }
    await new ProjectDocument(project.rootDirectory).update(doc =>
      doc.set(
        'Team Proposal',
        state.slots
          .map(s => `- **${s.template_id}** (${s.slot_id}): ${s.reason}`)
          .join('\n')
      )
    );
    return this.showNetwork(project, result, templates);
  }

  /** Save a custom template in the project, unless it is there already. */
  private saveProjectTemplate(source: string, project: Project): void {
    const { positions } = this.ctx;
    const { config } = parseTemplate(source);
    const existing = positions.find(config.id, project.rootDirectory);
    if (
      existing?.level === 'project' &&
      existing.version === templateVersion(config)
    ) {
      return;
    }
    if (positions.save === undefined) {
      throw new AIOfficeError('Custom templates can not be saved here');
    }
    positions.save(source, { projectRoot: project.rootDirectory });
  }

  private proposalContext(project: Project): ProposalContext {
    return {
      positions: this.ctx.positions,
      projectRoot: project.rootDirectory,
      modelFor: template => this.ctx.modelFor(template, project.textRule),
      checkModel: (backend, model) => {
        this.ctx.models(backend, model);
        this.ctx.requireMayRead(
          project.textRule ?? 'anywhere',
          backend,
          model,
          'this slot'
        );
      },
    };
  }

  /**
   * Keep the template versions a proposal's slots show, so the team is hired
   * from what the user reviewed even if a template changes meanwhile.
   */
  private rememberTemplates(project: Project, slots: readonly TeamSlot[]) {
    const versions = this.ctx.office.getDatabase().templateVersions;
    this.remembering = this.remembering
      .then(async () => {
        for (const slot of slots) {
          const template = this.ctx.positions.find(
            slot.template_id,
            project.rootDirectory
          );
          if (template?.version === slot.template_version) {
            await versions.save(template.version, template.config);
          }
        }
      })
      .catch((error: unknown) => {
        Logger.warn('Could not keep the templates of a team proposal', {
          projectId: project.id,
          error: errorMessage(error),
        });
      });
  }

  /** A project with its team, proposed or hired. */
  private teamFor(projectId: ProjectId) {
    const project = this.ctx.office.getProject(projectId);
    if (!project) throw new NotFoundError('Project', projectId);
    const teamId = project.teamId ?? `team-${projectId}`;
    const team = this.ctx.office.getTeam(teamId);
    if (!team) throw new NotFoundError('Team proposal', projectId);
    return { project, teamId, team };
  }
}

function describeProposal(
  projectId: ProjectId,
  teamId: TeamId,
  status: string,
  state: ProposalState,
  oneWorker: boolean | undefined
): TeamProposal {
  return {
    projectId,
    teamId,
    status,
    project_managers: state.slots.filter(s => s.role === 'project_manager')
      .length,
    ...state,
    // Once it is hired there is nothing to choose any more
    smallJob: oneWorker === true && status === 'proposed' ? true : undefined,
  };
}

/** An operation as it is recorded; custom templates by id only. */
function overrideData(teamId: TeamId, operation: ProposalOperation) {
  const { op, ...rest } = operation;
  const {
    slot_id: slotId,
    template_id: templateId,
    template,
    ...detail
  } = rest as Record<string, unknown>;
  return {
    teamId,
    operation: op,
    slotId: slotId as string | undefined,
    templateId:
      (templateId as string | undefined) ??
      (typeof template === 'string'
        ? parseTemplate(template).config.id
        : undefined),
    detail,
  };
}
