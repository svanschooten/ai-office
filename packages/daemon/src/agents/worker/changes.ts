/**
 * What changes about a hired worker while it works: its model, its folder,
 * its template and playbooks, the office's settings and message templates. A
 * turn that runs finishes on the old ones; the next one starts with
 * `applyAll`.
 */
import type { NotificationText } from '@svanschooten/ai-office-core/notifications';
import type { z } from 'zod';
import { fenced } from '@svanschooten/ai-office-core/checks';
import type { Playbook } from '@svanschooten/ai-office-core/config/playbooks';
import { templateVersion } from '@svanschooten/ai-office-core/config/positions';
import type {
  PositionSchema,
  WorkerSchema,
} from '@svanschooten/ai-office-core/config/schemas';
import {
  ValidationError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import { canonicalJson } from '@svanschooten/ai-office-core/events';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type {
  Address,
  MessageIntent,
} from '@svanschooten/ai-office-core/message';
import type { MessageRenderer } from '@svanschooten/ai-office-core/message-templates';
import { roleOf } from '@svanschooten/ai-office-core/roles';
import type { ToolId } from '@svanschooten/ai-office-core/tool-catalog';
import { validatePositionTools } from '../../tools/registry';
import type { WebPolicy } from '../../tools/web-guard';
import type { ContextSettings, LiveSettings, WorkerDeps } from './instance';

type WorkerConfig = z.infer<typeof WorkerSchema>;
type PositionConfig = z.infer<typeof PositionSchema>;

/** What a worker works from now; its tools and prompt are built from it. */
export interface WorkerSetup {
  config: WorkerConfig;
  position: PositionConfig;
  /** The playbooks this worker reads, in the versions it is pinned to. */
  playbooks: readonly Playbook[];
  /** The versions `playbooks` were loaded from, to go back to. */
  playbookPins: Readonly<Record<string, string>> | undefined;
  web: WebPolicy | undefined;
  variableDefaults: WorkerDeps['variableDefaults'];
  contextSettings: ContextSettings;
  /** What the office remembers of the user, as the agent was built with. */
  memory: string;
}

/** What the changes ask of their worker. */
export interface ChangesHost {
  terminated: () => boolean;
  /** Changes with the tools it has through connections, or the web. */
  outside: () => Promise<string>;
  /** Set up its tools and prompt from the setup as it is now. */
  buildAgent: (toolIds: readonly ToolId[]) => Promise<void>;
  /** A new prompt context, once the old one is done. */
  renewContext: () => Promise<void>;
  resetSummaries: () => void;
  saveConfig: () => Promise<void>;
  post: (fields: {
    to: Address;
    intent: MessageIntent;
    subject: string;
    markdown: string;
    metadata?: Record<string, unknown> | undefined;
  }) => Promise<string>;
  templates: WorkerDeps['templates'];
  playbookStore: WorkerDeps['playbooks'];
  memory: WorkerDeps['memory'];
  messageTemplates: () => MessageRenderer;
}

export class WorkerChanges {
  private nextTemplate: {
    config: PositionConfig;
    version: string;
    playbooks?: Record<string, string> | undefined;
  } | null = null;
  /** The folder changed and the tools are not built for it yet. */
  private folderMoved = false;
  /** Office settings to follow from the next turn. */
  private nextSettings: LiveSettings | null = null;
  /** The web policy or prompt variables changed and the agent is not built with them yet. */
  private settingsRebuild = false;
  /** What the model agent was last built with. */
  private built:
    | {
        toolIds: readonly ToolId[];
        messageRevision: number | undefined;
        outside: string;
      }
    | undefined;
  /** Moved to another model: the context is set up again at the next turn. */
  private contextStale = false;

  constructor(
    private readonly now: WorkerSetup,
    private readonly host: ChangesHost
  ) {}

  /** Apply what changed since the last turn. */
  async applyAll(): Promise<void> {
    await this.applyModelMove();
    await this.applyFolderMove();
    await this.applyNextTemplate();
    await this.applyNextSettings();
    await this.applyMessageTemplates();
    await this.applyOutside();
    await this.applyMemory();
  }

  /** Build the model agent with these tools, and remember with what. */
  async build(toolIds: readonly ToolId[]): Promise<void> {
    const { built } = this;
    const { memory } = this.now;
    // First: when this fails, nothing has changed yet
    const outside = await this.host.outside();
    this.now.memory = await this.memory();
    this.built = {
      toolIds,
      messageRevision: this.host.messageTemplates().revision,
      outside,
    };
    try {
      await this.host.buildAgent(toolIds);
    } catch (error) {
      // The agent is still the one of before, so what differs is seen again
      this.built = built;
      this.now.memory = memory;
      throw error;
    }
  }

  private async memory(): Promise<string> {
    const { current_project } = this.now.config;
    if (current_project === undefined) return '';
    return (await this.host.memory?.(current_project)) ?? '';
  }

  /**
   * What the office remembers changed. No fallback: a fact that the user
   * removed goes to no model again, so without a new agent there is no turn.
   * Last, for the agent that the other changes left.
   */
  private async applyMemory(): Promise<void> {
    if (this.built === undefined) return;
    if ((await this.memory()) === this.now.memory) return;
    await this.build(this.built.toolIds);
  }

  /** Another model from the next turn on. */
  modelMoved(): void {
    this.host.resetSummaries();
    this.contextStale = true;
  }

  /** Set the context up again after a move, before the turn uses it. */
  private async applyModelMove(): Promise<void> {
    if (!this.contextStale) return;
    this.contextStale = false;
    this.host.resetSummaries();
    await this.host.renewContext();
  }

  /**
   * The playbooks a position lists, in the versions given, in its order.
   * One whose version the office no longer has is left out, and logged.
   */
  async loadPlaybooks(
    position: PositionConfig,
    versions: Readonly<Record<string, string>> | undefined
  ): Promise<Playbook[]> {
    const loaded: Playbook[] = [];
    for (const id of position.playbooks ?? []) {
      const version =
        versions !== undefined && Object.hasOwn(versions, id)
          ? versions[id]
          : undefined;
      const playbook =
        version === undefined
          ? undefined
          : await this.host.playbookStore?.get(version);
      if (playbook === undefined) {
        Logger.warn(`Worker ${this.now.config.name} has no playbook ${id}`, {
          workerId: this.now.config.id,
          version,
        });
        continue;
      }
      loaded.push(playbook);
    }
    return loaded;
  }

  /** Work in another folder from the next turn on. */
  useFolder(folder: string): void {
    if (folder === this.now.config.root_directory) return;
    this.now.config = { ...this.now.config, root_directory: folder };
    this.folderMoved = true;
  }

  /** No fallback: the tools as built would still write to the old folder. */
  private async applyFolderMove(): Promise<void> {
    if (!this.folderMoved || this.built === undefined) return;
    await this.build(this.built.toolIds);
    this.folderMoved = false;
  }

  /**
   * Work from another version of the template from the next turn on. Its
   * role and the worker's backend and model stay as they are. With
   * `playbooks`, the playbook versions move as well.
   */
  async reload(
    position: PositionConfig,
    version: string,
    playbooks?: Record<string, string>
  ): Promise<void> {
    if (this.host.terminated()) return;
    validatePositionTools(position.tools, roleOf(position));
    if (roleOf(position) !== roleOf(this.now.position)) {
      throw new ValidationError(
        'role',
        `the template's role changed to ${roleOf(position)}; hire a new worker instead`
      );
    }
    await this.host.templates?.save(version, position);
    this.now.config = {
      ...this.now.config,
      template_version: version,
      ...(playbooks === undefined ? {} : { playbook_versions: playbooks }),
    };
    await this.host.saveConfig();
    this.nextTemplate = { config: position, version, playbooks };
  }

  private async applyNextTemplate(): Promise<void> {
    const next = this.nextTemplate;
    if (next === null) return;
    const previous = this.now.position;
    const previousPlaybooks = this.now.playbooks;
    const previousPins = this.now.playbookPins;
    const pins = next.playbooks ?? this.now.config.playbook_versions;
    try {
      this.now.position = next.config;
      this.now.playbooks = await this.loadPlaybooks(next.config, pins);
      await this.build(
        validatePositionTools(next.config.tools, roleOf(next.config))
      );
    } catch (error) {
      // Keep working from the version that worked, or every turn would fail
      this.now.position = previous;
      this.now.playbooks = previousPlaybooks;
      if (this.nextTemplate === next) this.nextTemplate = null;
      await this.revertTemplate(previous, previousPins, next.version, error);
      return;
    }
    this.now.playbookPins = pins;
    await this.host.renewContext();
    // A newer one may have arrived meanwhile
    if (this.nextTemplate === next) this.nextTemplate = null;
  }

  /** Pin the worker back to the template it works from, and say why. */
  private async revertTemplate(
    position: PositionConfig,
    pins: Readonly<Record<string, string>> | undefined,
    failed: string,
    error: unknown
  ): Promise<void> {
    const reason = errorMessage(error);
    Logger.error(
      `Worker ${this.now.config.name} could not use template ${failed}`,
      {
        workerId: this.now.config.id,
        error: reason,
      }
    );
    const version = templateVersion(position);
    await this.host.templates?.save(version, position);
    // Its playbooks go back too, or a restart would bring the new ones
    const { playbook_versions: _, ...rest } = this.now.config;
    this.now.config = {
      ...rest,
      template_version: version,
      ...(pins === undefined ? {} : { playbook_versions: { ...pins } }),
    };
    await this.host.saveConfig();
    await this.host
      .post({
        to: 'user',
        intent: 'notification',
        metadata: {
          notify: {
            kind: 'other',
            text: `${this.now.config.name} could not move to its new template`,
          } satisfies NotificationText,
        },
        subject: `Reload of ${this.now.config.name} failed`,
        markdown: `${this.now.config.name} could not move to version ${failed} of template \`${position.id}\` and keeps working from version ${version}.\n\n${fenced(reason)}`,
      })
      .catch(() => undefined);
  }

  /**
   * The office settings changed: the web policy, prompt variables and
   * context follow from the next turn.
   */
  useSettings(settings: LiveSettings): void {
    this.nextSettings = settings;
  }

  private async applyNextSettings(): Promise<void> {
    const next = this.nextSettings;
    if (next !== null) {
      this.nextSettings = null;
      const changed = (a: unknown, b: unknown) =>
        canonicalJson(a ?? null) !== canonicalJson(b ?? null);
      if (
        changed(next.web, this.now.web) ||
        changed(next.variableDefaults, this.now.variableDefaults)
      ) {
        this.settingsRebuild = true;
      }
      const context = changed(next.context ?? {}, this.now.contextSettings);
      this.now.web = next.web;
      this.now.variableDefaults = next.variableDefaults;
      this.now.contextSettings = next.context ?? {};
      if (context) {
        this.host.resetSummaries();
        await this.host.renewContext();
      }
    }
    const built = this.built;
    if (!this.settingsRebuild || built === undefined) return;
    try {
      await this.build(built.toolIds);
      this.settingsRebuild = false;
    } catch (error) {
      // The tools stay as they were; the next turn tries again
      Logger.warn(`Worker ${this.now.config.name} kept its tools and prompt`, {
        workerId: this.now.config.id,
        error: errorMessage(error),
      });
    }
  }

  /**
   * The user gave the project a connection or took one, turned a tool on or
   * off, or the web. The office refuses a call to what is off all the same.
   */
  private async applyOutside(): Promise<void> {
    const built = this.built;
    if (built === undefined || built.outside === (await this.host.outside())) {
      return;
    }
    await this.build(built.toolIds);
  }

  /**
   * The message templates changed: build the agent again, so the tools that
   * send them ask for the fields the templates have now.
   */
  private async applyMessageTemplates(): Promise<void> {
    const built = this.built;
    if (
      built === undefined ||
      built.messageRevision === this.host.messageTemplates().revision
    ) {
      return;
    }
    try {
      await this.build(built.toolIds);
    } catch (error) {
      // The tools stay as they were; the next turn tries again
      Logger.warn(`Worker ${this.now.config.name} kept its message tools`, {
        workerId: this.now.config.id,
        error: errorMessage(error),
      });
    }
  }
}
