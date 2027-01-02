/**
 * Messages being written, one per project and one per worker. They outlast
 * the form they are written in, which goes when a panel closes or the floor
 * changes, until the page is left or the user signs out.
 */
import { forgetTrays } from './attachments';
import { forgetShare } from './share';
import type { TextRule } from './text-rule';
import { reactive, ref } from 'vue';
import type { NewCheckpoint } from './checkpoints';
import type { Grant } from './outside';
import { emptyRoutine } from './routines';

export interface Draft {
  subject: string;
  markdown: string;
  to: 'pm' | 'ceo';
  /** The conversation it was begun in, which it may reply to. */
  thread: string | undefined;
}

const drafts = new Map<string, Draft>();

export function draftOf(projectId: string): Draft {
  let draft = drafts.get(projectId);
  if (draft === undefined) {
    draft = reactive<Draft>({
      subject: '',
      markdown: '',
      to: 'pm',
      thread: undefined,
    });
    drafts.set(projectId, draft);
  }
  return draft;
}

export const isEmpty = (draft: Draft): boolean =>
  draft.subject.trim() === '' && draft.markdown.trim() === '';

/** What was typed in a field since `sent` was sent from it: the next message. */
export function typedSince(sent: string, now: string): string {
  return now.startsWith(sent) ? now.slice(sent.length).trimStart() : now;
}

/** A message being written to a worker, kept the same way. */
export interface Letter {
  markdown: string;
  /**
   * Whether it answers its question, asks for an answer or only tells. Set
   * by the user, or by beginning to write: what happens meanwhile doesn't
   * make it something else.
   */
  kind: 'answer' | 'ask' | 'note' | undefined;
  /** The question an answer is for. */
  question: string | undefined;
}

const letters = new Map<string, Letter>();

export function letterTo(workerId: string): Letter {
  let letter = letters.get(workerId);
  if (letter === undefined) {
    letter = reactive<Letter>({
      markdown: '',
      kind: undefined,
      question: undefined,
    });
    letters.set(workerId, letter);
  }
  return letter;
}

/** The project being described, in the office as on the projects page. */
interface NewProject {
  name: string;
  description: string;
  rootDirectory: string;
  /** Unset for those of the office's settings. */
  checkpoints: NewCheckpoint[] | undefined;
  /** Leave out what the office remembers of the user. */
  withoutMemory: boolean;
  /** What its workers get from outside. */
  connections: Grant[];
  web: boolean;
  /** Which models may get its text; empty for the office's setting. */
  textRule: TextRule | '';
}
const nothing = (): NewProject => ({ name: '', description: '', rootDirectory: '', checkpoints: undefined, withoutMemory: false, connections: [], web: true, textRule: '' });
export const newProject = reactive<NewProject>(nothing());
export const forgetNewProject = () => Object.assign(newProject, nothing());

/** The small job being described, the same way. */
const NO_JOB = { name: '', description: '', rootDirectory: '', position: '', backend: '', model: '', withoutMemory: false, web: true };
const emptyJob = () => ({ ...NO_JOB, connections: [] as Grant[], textRule: '' as TextRule | '', limits: { cost: '', tokens: '' } });
export const newJob = reactive(emptyJob());
export const forgetNewJob = () => Object.assign(newJob, emptyJob());

/** The routine being described, the same way. */
export const newRoutine = reactive(emptyRoutine());
export const forgetNewRoutine = () => Object.assign(newRoutine, emptyRoutine());

/** Answers being written: to what is in the inbox, by item, on its page or in the tray; to a project's questions; and to a small job. */
export const answers = reactive<Record<string, string>>({});

/** A position template being edited: the text, and what it was changed from. */
export interface TemplateDraft {
  text: string;
  loaded: string;
}

const templates = new Map<string, TemplateDraft>();

/** The template of a position, or of a new one without an id: the same one for each form it is open in. */
export function templateOf(id = ''): TemplateDraft {
  let draft = templates.get(id);
  if (draft === undefined) {
    draft = reactive<TemplateDraft>({ text: '', loaded: '' });
    templates.set(id, draft);
  }
  return draft;
}
export const forgetTemplate = (id = '') => templates.delete(id);

/** The office's settings being edited, and what they were changed from. */
export const settingsDraft = {
  draft: ref<Record<string, unknown>>({}),
  saved: ref<Record<string, unknown>>({}),
  /** What was typed in a field and doesn't parse yet, by its path. */
  texts: reactive(new Map<string, string>()),
};

export function forgetDrafts(): void {
  settingsDraft.draft.value = {};
  settingsDraft.saved.value = {};
  settingsDraft.texts.clear();
  templates.clear();
  for (const id of Object.keys(answers)) delete answers[id];
  forgetNewProject();
  forgetNewJob();
  forgetNewRoutine();
  drafts.clear();
  letters.clear();
  forgetTrays();
  forgetShare();
}
