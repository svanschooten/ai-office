/**
 * Showing a project's files in the file browser of this computer, or opening
 * one in an editor. Workers write these files, so nothing here starts a file
 * with its default program, and an editor gets no folder (ADR-029).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { EDITORS, type EditorId } from '@svanschooten/ai-office-core/desktop';
import {
  NotFoundError,
  UnavailableError,
  UnprocessableError,
  ValidationError,
} from '@svanschooten/ai-office-core/errors';
import { isInside } from '../data-folder';
import { browserCommands, editorCommands, findEditors } from './programs';
import {
  desktopOf,
  thisSystem,
  type Command,
  type DesktopKind,
  type System,
} from './system';

export interface DesktopState {
  available: boolean;
  /** Why nothing can be opened. */
  why?: string | undefined;
  /** Those that were found. */
  editors: { id: EditorId; name: string }[];
  /** The one used unless another is asked for. */
  editor?: EditorId | undefined;
}

export interface DesktopOptions {
  /** The editor in the settings. */
  editor: () => EditorId | undefined;
  /** Where the changes of a project are written to open them. */
  folder: string;
  system?: System | undefined;
}

/** Names an editor takes for a list of folders and settings to load. */
const WORKSPACE = /\.(code-workspace|sublime-project|sublime-workspace)$/i;

export class Desktop {
  private readonly system: System;

  constructor(private readonly options: DesktopOptions) {
    this.system = options.system ?? thisSystem();
  }

  async state(): Promise<DesktopState> {
    const kind = desktopOf(this.system);
    if (typeof kind === 'object') {
      return { available: false, why: kind.why, editors: [] };
    }
    const found = await findEditors(kind, this.system);
    const editors = [...found.keys()].map(id => ({ id, name: EDITORS[id] }));
    return {
      available: true,
      editors,
      editor: this.options.editor() ?? editors[0]?.id,
    };
  }

  /** Show a file or folder in its folder; the project's own when left out. */
  async show(root: string, file?: string): Promise<void> {
    const kind = this.require();
    const target = locate(root, file);
    await this.startOne(
      await browserCommands(kind, this.system, target, file === undefined),
      'the file browser'
    );
  }

  /** Open a file in an editor; returns the editor's name. */
  async edit(root: string, file: string, asked?: EditorId): Promise<string> {
    const kind = this.require();
    const target = locate(root, file);
    if (!fs.statSync(target).isFile()) {
      throw new UnprocessableError(
        `${file} is not a file. Only the file browser shows a folder: it can hold tasks and settings that an editor runs`
      );
    }
    if (WORKSPACE.test(target)) {
      throw new UnprocessableError(
        `An editor would load the folders and settings that ${file} names, which agents may have written. Show it in the file browser instead`
      );
    }
    return this.editFile(kind, target, asked);
  }

  /** Open text of the office's own, such as the changes of a project. */
  async editText(
    name: string,
    content: Buffer,
    asked?: EditorId
  ): Promise<string> {
    const kind = this.require();
    const { folder } = this.options;
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const file = path.join(folder, path.basename(name));
    fs.rmSync(file, { force: true });
    fs.writeFileSync(file, content, { mode: 0o600, flag: 'wx' });
    return this.editFile(kind, file, asked);
  }

  private require(): DesktopKind {
    const kind = desktopOf(this.system);
    if (typeof kind === 'object') throw new UnavailableError(kind.why);
    return kind;
  }

  private async editFile(
    kind: DesktopKind,
    file: string,
    asked: EditorId | undefined
  ): Promise<string> {
    const found = await findEditors(kind, this.system);
    const id = asked ?? this.options.editor() ?? found.keys().next().value;
    if (id === undefined) {
      throw new UnavailableError(
        `The office found none of the editors it knows: ${Object.values(EDITORS).join(', ')}`
      );
    }
    const program = found.get(id);
    if (program === undefined) {
      throw new ValidationError(
        'editor',
        `${EDITORS[id]} was not found on this computer. Found: ${[...found.keys()].join(', ') || 'none'}`
      );
    }
    await this.startOne(
      await editorCommands(kind, this.system, program, file),
      EDITORS[id]
    );
    return EDITORS[id];
  }

  private async startOne(commands: Command[], name: string): Promise<void> {
    for (const command of commands) {
      if (await this.system.start(command)) return;
    }
    throw new UnavailableError(
      commands.length === 0
        ? 'No file browser was found on this computer'
        : `Could not start ${name}`
    );
  }
}

/** The real path of what a project holds; nothing outside it. */
function locate(root: string, file?: string): string {
  const real = (at: string, missing: string) => {
    try {
      return fs.realpathSync(at);
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code !== 'ENOENT' && code !== 'ENOTDIR' && code !== 'ELOOP') {
        throw error;
      }
      throw new NotFoundError(missing, at);
    }
  };
  const folder = real(root, "The project's folder");
  if (file === undefined) return folder;
  const target = real(path.join(folder, file), 'File');
  if (!isInside(target, folder)) {
    throw new UnprocessableError(`${file} leads outside the project`);
  }
  return target;
}
