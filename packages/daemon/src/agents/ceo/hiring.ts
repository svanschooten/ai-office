/**
 * Hiring: a team the user approved is hired and briefed, staff requested
 * for a running team is hired or turned down, and a lost manager's
 * replacement takes over. Changes to teams run one after the other, so the
 * worker limits hold.
 */
import { newId } from '@svanschooten/ai-office-core/ids';
import {
  AIOfficeError,
  LimitExceededError,
  NotFoundError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import {
  InvalidTransition,
  nextProjectState,
} from '@svanschooten/ai-office-core/lifecycle';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type { Address } from '@svanschooten/ai-office-core/message-bus';
import { ProjectDocument } from '@svanschooten/ai-office-core/project-document';
import { answersBrief } from '@svanschooten/ai-office-core/project-questions';
import { roleOf } from '@svanschooten/ai-office-core/roles';
import type { HiringService } from '@svanschooten/ai-office-core/services';
import type { TeamSlot } from '@svanschooten/ai-office-core/team-proposal';
import { nonEmpty } from '@svanschooten/ai-office-core/text';
import {
  MessagePriority,
  type Project,
  type ProjectBudget,
  type ProjectId,
  type TeamId,
} from '@svanschooten/ai-office-core/types';
import { isProjectManager } from '@svanschooten/ai-office-core/roles';
import type { Template } from '@svanschooten/ai-office-core/config/positions';
import type { Workstream } from '../../store/repositories/teams';
import type { StaffRequest } from '../../store/repositories/staff-requests';
import type { PendingTeam } from '../office';
import type { WorkerInstance } from '../worker/instance';
import {
  FINAL_PROJECT_STATES,
  requireFolder,
  type CeoContext,
  type HiringSteps,
} from './context';
import { validateSlots } from './proposals';
import { RosterMember, renderPlanningKickoff, workstreamNames } from './team';

export class TeamHiring implements HiringService, HiringSteps {
  constructor(private readonly ctx: CeoContext) {}

  /**
   * Approve a team proposal
   * @param teamId Team ID to approve
   */
  approveTeam(
    teamId: TeamId,
    options: { budget?: ProjectBudget | undefined } = {}
  ): Promise<void> {
    return this.ctx.serialize(() => this.hireTeam(teamId, options.budget));
  }

  /**
   * Reject a team proposal
   * @param teamId Team ID to reject
   */
  async rejectTeam(teamId: TeamId): Promise<void> {
    this.ctx.requireRunning();
    const { office } = this.ctx;

    const pendingTeam = office.getTeam(teamId);
    if (!pendingTeam) {
      throw new NotFoundError('Team proposal', teamId);
    }

    // Only a proposal can be rejected: a team that was approved has workers
    if (pendingTeam.status !== 'proposed') {
      throw new InvalidTransition('team', pendingTeam.status, 'reject');
    }

    // Check the project can fail before changing the team
    const project = office.getProject(pendingTeam.projectId);
    if (project) nextProjectState(project.status, 'fail');
    await office.lifecycle.team(teamId, pendingTeam, 'disband', 'user');
    if (project) {
      // The project can be re-evaluated and proposed again
      await office.lifecycle.project(project, 'fail', 'user');
    }

    await office.deleteTeam(teamId);
    await this.ctx.events.emit({
      type: 'team.rejected',
      actor: 'user',
      projectId: pendingTeam.projectId,
      data: { teamId },
    });
    if (this.ctx.currentProjectId === pendingTeam.projectId) {
      this.ctx.currentProjectId = null;
    }

    Logger.info('Team proposal rejected', { teamId });
  }

  /** Hire the staff the user approves, replacing a lost manager. */
  approveStaff(requestId: string): Promise<void> {
    return this.ctx.serialize(() => this.hireStaff(requestId));
  }

  /** Turn down proposed staff. A project short of a manager stays paused. */
  async rejectStaff(requestId: string): Promise<void> {
    this.ctx.requireRunning();
    const request = await this.ctx.oversight.requireOpenRequest(requestId);
    const requests = this.ctx.office.getDatabase().staffRequests;
    if (!(await requests.setStatus(requestId, 'proposed', 'rejected'))) {
      throw new InvalidTransition('staff request', request.status, 'reject');
    }
    await this.ctx.events.emit({
      type: 'staff.rejected',
      actor: 'user',
      projectId: request.projectId,
      data: staffData(request),
    });
    await this.ctx.oversight.answer(
      request,
      'The user rejected your staff request. Carry on with the team you have.'
    );
  }

  /** Finish hiring a team whose assembly was cut short. */
  async resumeStaffing(project: Project): Promise<void> {
    const teamId = project.teamId ?? `team-${project.id}`;
    const team = this.ctx.office.getTeam(teamId);
    if (team === undefined) return;
    await this.ctx.serialize(async () => {
      if (project.status !== 'staffing') return;
      await this.assembleTeam(
        project,
        teamId,
        team,
        this.ctx.proposals.proposalOf(project, team).slots
      );
    });
  }

  /** The lead of a project in planning has its kick-off, or gets it now. */
  async ensurePlanning(project: Project): Promise<void> {
    const { office } = this.ctx;
    const team = Array.from(office.getActiveWorkers().values()).filter(
      w => w.getConfig().current_project === project.id
    );
    const lead = team.find(w => w.getConfig().lead === true);
    if (lead === undefined) return;
    const mail = await office
      .getDatabase()
      .messages.mailbox(`worker:${lead.getConfig().id}`);
    if (mail.some(m => m.from === 'ceo')) return;
    await this.kickOff(project, project.teamId!, lead, team);
  }

  private async hireTeam(
    teamId: TeamId,
    budget: ProjectBudget | undefined
  ): Promise<void> {
    this.ctx.requireRunning();
    const { office, proposals } = this.ctx;

    const pendingTeam = office.getTeam(teamId);
    if (!pendingTeam) {
      throw new NotFoundError('Team proposal', teamId);
    }

    // Only a proposal can be approved (anything else is a 409)
    if (pendingTeam.status !== 'proposed') {
      throw new InvalidTransition('team', pendingTeam.status, 'approve');
    }

    const proposed = office.getProject(pendingTeam.projectId);
    if (!proposed) {
      throw new NotFoundError('Project', pendingTeam.projectId);
    }
    this.ctx.requireAwayFromOffice(proposed);
    requireFolder(proposed);
    const proposal = proposals.proposalOf(proposed, pendingTeam);
    // The versions the user saw, as they will be hired
    const pinned = new Map<string, Template | undefined>();
    for (const slot of proposal.slots) {
      pinned.set(
        slot.slot_id,
        await proposals.slotTemplate(slot, proposed.rootDirectory)
      );
    }
    validateSlots(proposal.slots, (_id, slot) =>
      slot === undefined ? undefined : pinned.get(slot.slot_id)
    );
    for (const { slot_id, backend, model } of proposal.slots) {
      this.ctx.requireMayRead(
        proposed.textRule ?? 'anywhere',
        backend,
        model,
        `slot ${slot_id}`
      );
    }
    await this.checkHiringLimits(proposal.slots.length);

    Logger.info('Approving team proposal', {
      teamId,
      projectId: pendingTeam.projectId,
    });

    await this.ctx.events.emit({
      type: 'team.approved',
      actor: 'user',
      projectId: pendingTeam.projectId,
      data: { teamId },
    });
    const project = office.getProject(pendingTeam.projectId);
    if (!project) {
      throw new NotFoundError('Project', pendingTeam.projectId);
    }
    // Check both lifecycles before changing either
    nextProjectState(project.status, 'approve_team');
    const wanted = budget ?? proposal.budget;
    if (wanted !== undefined)
      await this.ctx.projects.applyBudget(project, wanted);
    await office.lifecycle.team(teamId, pendingTeam, 'approve', 'user');
    await office.lifecycle.project(project, 'approve_team', 'user');
    this.ctx.managedTeams.add(teamId);

    await new ProjectDocument(project.rootDirectory).update(doc =>
      doc.setStatus(project.status)
    );

    pendingTeam.proposal = proposal;
    await office.saveTeam(teamId, pendingTeam);
    await this.assembleTeam(project, teamId, pendingTeam, proposal.slots);
  }

  /** Hire an approved team and brief its lead. */
  private async assembleTeam(
    project: Project,
    teamId: TeamId,
    team: PendingTeam,
    slots: readonly TeamSlot[]
  ): Promise<void> {
    const { office } = this.ctx;
    try {
      const hired = await this.staffTeam(project, teamId, team, slots);

      if (team.status === 'approved') {
        await office.lifecycle.team(teamId, team, 'activate', 'ceo');
      }
      await office.lifecycle.project(project, 'team_ready', 'ceo');
      Logger.info('Team assembly complete', { teamId });

      // The lead manager plans; it brings in the others as it needs them
      const lead = hired.find(w => w.getConfig().lead === true);
      if (!lead) {
        throw new AIOfficeError(`Team ${teamId} has no lead project manager`);
      }
      await this.kickOff(project, teamId, lead, hired);
    } catch (error) {
      Logger.error('Failed to assemble team', {
        teamId,
        error: errorMessage(error),
      });
      // A pause or a stop meanwhile is not a failure
      if (!this.ctx.isStopping && project.status !== 'paused') {
        await office.lifecycle
          .project(project, 'fail', 'ceo')
          .catch(() => undefined);
      }
      throw error;
    }

    await this.ctx.persistProject(project.id);
  }

  private async kickOff(
    project: Project,
    teamId: TeamId,
    lead: WorkerInstance,
    team: readonly WorkerInstance[]
  ): Promise<void> {
    const members = team.filter(w => w !== lead).map(rosterEntry);
    await this.ctx.messageBus.publish({
      id: newId(),
      from: 'ceo',
      to: `worker:${lead.getConfig().id}` as Address,
      intent: 'delegate',
      subject: 'project',
      markdown: `${renderPlanningKickoff(
        {
          teamId,
          projectTitle: nonEmpty(project.name) ?? project.id,
          description: [project.description, answersBrief(project)]
            .filter(part => part !== '')
            .join('\n\n'),
          members,
        },
        this.ctx.messageTemplates,
        lead.getPosition().messages
      )}${await this.ctx.board.checkpoints.brief(project.id, true)}${this.ctx.board.checkpoints.proposeBrief(project.id)}`,
      projectId: project.id,
      metadata: { projectId: project.id, teamMembers: members },
      priority: MessagePriority.HIGH,
      createdAt: new Date().toISOString(),
    });
  }

  /**
   * Hire a team: the managers first, then the workers, spread over the
   * workstreams of the managers after the lead.
   */
  private async staffTeam(
    project: Project,
    teamId: TeamId,
    team: PendingTeam,
    slots: readonly TeamSlot[]
  ): Promise<WorkerInstance[]> {
    const managers = slots.filter(s => s.role === 'project_manager');
    const workers = slots.filter(s => s.role !== 'project_manager');
    const names = workstreamNames(team.analysis, managers.length);
    const workstreams: Workstream[] = [];
    const hired: WorkerInstance[] = [];
    // Hired already, when an assembly cut short is finished
    const present = Array.from(
      this.ctx.office.getActiveWorkers().values()
    ).filter(w => w.getConfig().team === teamId);
    const claim = (
      slot: TeamSlot,
      legacy: (w: WorkerInstance) => boolean
    ): WorkerInstance | undefined => {
      // Workers hired before slots had ids match by position and place
      const index = present.findIndex(
        w => w.getConfig().slot_id === slot.slot_id
      );
      const at =
        index !== -1
          ? index
          : present.findIndex(
              w =>
                w.getConfig().slot_id === undefined &&
                w.getConfig().position === slot.template_id &&
                legacy(w)
            );
      return at === -1 ? undefined : present.splice(at, 1)[0];
    };

    for (const [index, slot] of managers.entries()) {
      const workstream = index === 0 ? undefined : names[index - 1];
      const worker =
        claim(
          slot,
          w =>
            (w.getConfig().lead === true) === (index === 0) &&
            w.getConfig().workstream === workstream
        ) ??
        (await this.hireWorker(project, teamId, slot, {
          lead: index === 0,
          workstream,
        }));
      hired.push(worker);
      if (workstream !== undefined) {
        workstreams.push({
          name: workstream,
          managerId: worker.getConfig().id,
          workerIds: [],
        });
      }
    }
    // The lead keeps a share of the workers: theirs have no workstream
    for (const [index, slot] of workers.entries()) {
      const stream =
        workstreams.length === 0
          ? undefined
          : workstreams[(index % (workstreams.length + 1)) - 1];
      const worker =
        claim(slot, w => w.getConfig().workstream === stream?.name) ??
        (await this.hireWorker(project, teamId, slot, {
          workstream: stream?.name,
        }));
      hired.push(worker);
      stream?.workerIds.push(worker.getConfig().id);
    }
    if (workstreams.length > 0) {
      team.workstreams = workstreams;
      await this.ctx.office.saveTeam(teamId, team);
    }
    return hired;
  }

  private async hireWorker(
    project: Project,
    teamId: TeamId,
    slot: Pick<TeamSlot, 'template_id' | 'reason'> &
      Partial<
        Pick<
          TeamSlot,
          'slot_id' | 'variables' | 'backend' | 'model' | 'template_version'
        >
      >,
    assignment: { lead?: boolean; workstream?: string | undefined }
  ): Promise<WorkerInstance> {
    const { globalConfig } = this.ctx;
    const template = await this.ctx.proposals.slotTemplate(
      slot,
      project.rootDirectory
    );
    if (template === undefined) {
      throw new NotFoundError('Position', slot.template_id);
    }
    const position = template.config;
    const role = roleOf(position);
    const usual = this.ctx.modelFor(position, project.textRule);
    const { backend = usual.backend, model = usual.model } = slot;
    this.ctx.requireMayRead(
      project.textRule ?? 'anywhere',
      backend,
      model,
      position.name
    );
    const name = this.ctx.nameAllocator.allocate(
      globalConfig.name_collision_strategy
    );
    Logger.info(`Spawning worker: ${name} (${position.id})`);

    const worker = await this.ctx.spawner.spawn(name, position, {
      team: teamId,
      rootDirectory: project.rootDirectory,
      projectId: project.id,
      spawnReason: slot.reason.slice(0, 500),
      slotId: slot.slot_id,
      version: template.version,
      backend,
      model,
      role,
      lead: role === 'project_manager' ? assignment.lead === true : undefined,
      workstream: assignment.workstream,
      // An empty value switches off a `{{#lead}}` part of the prompt
      variables:
        role === 'project_manager'
          ? {
              ...slot.variables,
              lead: assignment.lead === true ? 'true' : '',
              workstream: assignment.workstream ?? '',
            }
          : slot.variables,
    });
    this.ctx.office.addWorker(worker.getConfig().id, worker);
    return worker;
  }

  private async hireStaff(requestId: string): Promise<void> {
    this.ctx.requireRunning();
    const { office, oversight } = this.ctx;
    const request = await oversight.requireOpenRequest(requestId);
    if (request.status !== 'proposed') {
      throw new InvalidTransition('staff request', request.status, 'approve');
    }
    const project = office.getProject(request.projectId);
    const teamId = project?.teamId;
    const team = teamId === undefined ? undefined : office.getTeam(teamId);
    if (project === undefined || teamId === undefined || team === undefined) {
      throw new NotFoundError('Project team', request.projectId);
    }
    if (FINAL_PROJECT_STATES.includes(project.status)) {
      throw new InvalidTransition('project', project.status, 'staff');
    }
    this.ctx.requireAwayFromOffice(project);
    requireFolder(project);
    const position = this.ctx.positions.require(
      request.positionId,
      project.rootDirectory
    );
    const requests = office.getDatabase().staffRequests;

    // Checked before anything changes; the manager being replaced makes room
    const current = (await office.getDatabase().workers.listActive()).filter(
      w => w.config.team === teamId && w.id !== request.replaces
    ).length;
    await this.checkHiringLimits(request.count, current, request.replaces);
    // Before the manager that is replaced has left
    const { backend, model } = this.ctx.modelFor(position, project.textRule);
    this.ctx.requireMayRead(
      project.textRule ?? 'anywhere',
      backend,
      model,
      position.name
    );
    if (!(await requests.setStatus(requestId, 'proposed', 'approved'))) {
      throw new InvalidTransition('staff request', 'answered', 'approve');
    }
    if (request.replaces !== undefined) {
      await office.getActiveWorkers().get(request.replaces)?.terminate();
    }

    const hired: WorkerInstance[] = [];
    try {
      for (let i = 0; i < request.count; i++) {
        hired.push(
          await this.hireAdditional(project, teamId, team, position, request)
        );
      }
    } catch (error) {
      // What could not be hired stays open
      if (hired.length === 0) {
        await requests.setStatus(requestId, 'approved', 'proposed');
      }
      throw error;
    }
    await this.ctx.events.emit({
      type: 'staff.approved',
      actor: 'user',
      projectId: project.id,
      data: staffData(request),
    });
    const roster = hired.map(
      w => `${w.getConfig().name} ('${w.getConfig().id}')`
    );
    await oversight.answer(
      request,
      `The user approved your staff request. Hired: ${roster.join(', ')}.`
    );

    if (request.replaces === undefined) return;
    if (
      project.status === 'paused' &&
      project.pauseReason === 'project_manager' &&
      (await oversight.openRequests(project.id)).every(
        r => r.replaces === undefined
      )
    ) {
      await this.ctx.projects.resumeProject(project.id);
    }
    await this.handOver(project, hired[0]!);
  }

  /** One more member of a running team, in the requested place. */
  private async hireAdditional(
    project: Project,
    teamId: TeamId,
    team: PendingTeam,
    position: { id: string; role?: 'worker' | 'project_manager' | undefined },
    request: StaffRequest
  ): Promise<WorkerInstance> {
    const manager = roleOf(position) === 'project_manager';
    let workstream = request.workstream;
    // An added manager owns a workstream of its own
    if (manager && request.replaces === undefined) {
      workstream = `workstream-${(team.workstreams?.length ?? 0) + 1}`;
    }
    const worker = await this.hireWorker(
      project,
      teamId,
      { template_id: position.id, reason: request.reason },
      { lead: manager && request.lead, workstream }
    );
    const id = worker.getConfig().id;
    const streams = [...(team.workstreams ?? [])];
    const index = streams.findIndex(s => s.name === workstream);
    const stream = streams[index];
    if (workstream !== undefined) {
      if (stream === undefined) {
        if (manager) {
          streams.push({ name: workstream, managerId: id, workerIds: [] });
        }
      } else {
        streams[index] = manager
          ? { ...stream, managerId: id }
          : { ...stream, workerIds: [...stream.workerIds, id] };
      }
      team.workstreams = streams;
      await this.ctx.office.saveTeam(teamId, team);
    }
    return worker;
  }

  /** Bring a replacement manager up to date. */
  private async handOver(
    project: Project,
    manager: WorkerInstance
  ): Promise<void> {
    const members = Array.from(this.ctx.office.getActiveWorkers().values())
      .filter(
        w => w !== manager && w.getConfig().current_project === project.id
      )
      .map(rosterEntry);
    const list = members
      .map(m => `- ${m.name} (${m.position}): use '${m.id}'`)
      .join('\n');
    await this.ctx.messageBus.publish({
      id: newId(),
      from: 'ceo',
      to: `worker:${manager.getConfig().id}` as Address,
      intent: 'delegate',
      subject: 'Take over the project',
      markdown: `You replace a project manager of project "${nonEmpty(project.name) ?? project.id}". The project is ${project.status}.\n\nThe project objective is: ${project.description}\n\nYour team:\n${list}\n\nRead the project document (manage_project_doc), find where the work stands and carry on from there.`,
      projectId: project.id,
      metadata: { projectId: project.id, teamMembers: members },
      priority: MessagePriority.HIGH,
      createdAt: new Date().toISOString(),
    });
  }

  /**
   * Refuse to hire a team that would pass `max_workers_per_team` or
   * `max_total_workers`. Workers of ended projects rest and don't count.
   */
  private async checkHiringLimits(
    size: number,
    /** Already in the team. */
    inTeam = 0,
    /** A worker that leaves as these are hired. */
    leaving?: string
  ): Promise<void> {
    const { globalConfig } = this.ctx;
    const perTeam = globalConfig.max_workers_per_team;
    if (perTeam !== undefined && inTeam + size > perTeam) {
      throw new LimitExceededError(
        `The team needs ${inTeam + size} workers; max_workers_per_team is ${perTeam}`
      );
    }
    const total = globalConfig.max_total_workers;
    if (total === undefined) return;
    const working = await this.workingBesides(leaving);
    if (working + size > total) {
      throw new LimitExceededError(
        `Hiring ${size} workers would make ${working + size}; max_total_workers is ${total}`
      );
    }
  }

  requireRoom(size: number): Promise<void> {
    return this.checkHiringLimits(size);
  }

  async hireForJob(
    project: Project,
    slot: Pick<TeamSlot, 'template_id' | 'reason' | 'backend' | 'model'>
  ): Promise<string> {
    const worker = await this.hireWorker(
      project,
      `team-${project.id}`,
      slot,
      {}
    );
    return worker.getConfig().id;
  }

  async requireRoomFor(projectId: ProjectId): Promise<void> {
    const total = this.ctx.globalConfig.max_total_workers;
    if (total === undefined) return;
    const team = (
      await this.ctx.office.getDatabase().workers.listActive()
    ).filter(w => w.config.current_project === projectId).length;
    const working = await this.workingBesides();
    if (working + team > total) {
      throw new LimitExceededError(
        `The team of ${team} would make ${working + team} workers; max_total_workers is ${total}`
      );
    }
  }

  /** How many workers have a project that goes on. */
  private async workingBesides(leaving?: string): Promise<number> {
    const { office } = this.ctx;
    const hired = await office.getDatabase().workers.listActive();
    return hired.filter(w => {
      if (w.id === leaving) return false;
      const project = w.currentProject ?? w.config.current_project;
      const status =
        project === undefined ? undefined : office.getProject(project)?.status;
      return status === undefined || !FINAL_PROJECT_STATES.includes(status);
    }).length;
  }
}

function rosterEntry(worker: WorkerInstance): RosterMember {
  const config = worker.getConfig();
  return {
    id: config.id,
    name: config.name,
    position: worker.getPosition().id,
    role: isProjectManager(config) ? 'project_manager' : 'worker',
    workstream: config.workstream,
  };
}

function staffData(request: StaffRequest) {
  return {
    requestId: request.id,
    positionId: request.positionId,
    count: request.count,
    replaces: request.replaces,
  };
}
