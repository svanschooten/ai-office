/**
 * Messages being written, one per project. They outlast the form they are
 * written in, which goes when a panel closes or the floor changes, until the
 * page is left or the user signs out.
 */
import { reactive } from 'vue';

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

export function forgetDrafts(): void {
  drafts.clear();
}
