/**
 * The questions the CEO's analysis asks the user, the parts of the request it
 * finds unclear, and the user's answers to both. The answers are kept with the
 * project; `project.md` shows them under each question.
 */
import { ENDED_PROJECT_STATES } from './lifecycle';
import type { ParsedDocument } from './project-document';
import type { Project } from './types';

type Asked = Pick<
  Project,
  'questions' | 'answers' | 'ambiguities' | 'dismissed'
>;

/** The user's answer to a question, if there is one. */
export function answerTo(
  { answers }: Pick<Project, 'answers'>,
  question: string
): string | undefined {
  // A model writes the questions: one may be called `constructor`
  return answers !== undefined && Object.hasOwn(answers, question)
    ? answers[question]
    : undefined;
}

/** Something the analysis wants to know, and what the user made of it. */
export interface AskedItem {
  question: string;
  /** `ambiguity`: no question, but a part of the request it finds unclear. */
  kind: 'question' | 'ambiguity';
  answer?: string | undefined;
  /** An ambiguity the user doesn't care to settle. */
  dismissed?: true | undefined;
}

/** The questions, then what is unclear; what is both is asked once. */
export function askedOf(project: Asked): AskedItem[] {
  const questions = project.questions ?? [];
  const ambiguities = (project.ambiguities ?? []).filter(
    text => !questions.includes(text)
  );
  const item = (question: string, kind: AskedItem['kind']): AskedItem => {
    const answer = answerTo(project, question);
    return {
      question,
      kind,
      ...(answer !== undefined && { answer }),
      ...(kind === 'ambiguity' &&
        answer === undefined &&
        project.dismissed?.includes(question) === true && { dismissed: true }),
    };
  };
  return [
    ...questions.map(text => item(text, 'question')),
    ...ambiguities.map(text => item(text, 'ambiguity')),
  ];
}

const isOpen = ({ answer, dismissed }: AskedItem): boolean =>
  answer === undefined && dismissed === undefined;

export function openQuestions(project: Asked): string[] {
  return askedOf(project)
    .filter(isOpen)
    .map(item => item.question);
}

/** What to show of them: once the project has ended, no unclear parts that were left open. */
export function shownQuestions(
  project: Asked & Pick<Project, 'status'>
): AskedItem[] {
  const ended = ENDED_PROJECT_STATES.includes(project.status);
  return askedOf(project).filter(
    item => !(ended && item.kind === 'ambiguity' && isOpen(item))
  );
}

/**
 * Take over what a new analysis asks: what the user answered or dismissed
 * stays, and what is new comes after it. What was dismissed stays so, also
 * when it is now asked as a question.
 */
export function takeQuestions(
  project: Asked,
  asked: Pick<Asked, 'questions' | 'ambiguities'>
): void {
  const settled = askedOf(project).filter(item => !isOpen(item));
  const after = (kind: AskedItem['kind'], more: readonly string[] = []) => {
    const kept = settled.filter(i => i.kind === kind).map(i => i.question);
    const all = [...new Set([...kept, ...more])];
    return all.length === 0 ? undefined : all;
  };
  const dismissed = settled.filter(i => i.dismissed).map(i => i.question);
  project.questions = after(
    'question',
    asked.questions?.filter(text => !dismissed.includes(text))
  );
  project.ambiguities = after('ambiguity', asked.ambiguities);
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** The questions the user ticked in `project.md`, on one line each. */
export function tickedIn(document: ParsedDocument): Set<string> {
  return new Set(
    (document.get('Questions') ?? '')
      .split('\n')
      .map(line => /^\s*[-*] \[x\] (.*)$/i.exec(line)?.[1]?.trim())
      .filter((text): text is string => text !== undefined)
  );
}

/** Under a dismissed ambiguity in `project.md`. */
const DISMISSED = 'Dismissed by the user: decide what is sensible.';

/**
 * The body of the Questions section. Each answer is quoted, so that no
 * heading or code block in it breaks up the document.
 */
export function renderQuestions(
  project: Asked,
  /** Questions the user ticked by hand, on one line each. */
  ticked: ReadonlySet<string> = new Set()
): string {
  const list = (kind: AskedItem['kind'], intro: string): string[] => {
    const lines = askedOf(project)
      .filter(item => item.kind === kind)
      .map(({ question, answer, dismissed }) => {
        const text = oneLine(question);
        const note = dismissed === true ? DISMISSED : answer;
        const mark = note !== undefined || ticked.has(text) ? 'x' : ' ';
        return [
          `- [${mark}] ${text}`,
          ...(note === undefined
            ? []
            : note.split('\n').map(line => `  > ${line}`.trimEnd())),
        ].join('\n');
      });
    return lines.length === 0 ? [] : [`${intro}\n\n${lines.join('\n')}`];
  };
  return [
    ...list(
      'question',
      'Please answer these questions to clarify the project:'
    ),
    ...list('ambiguity', 'This is unclear. Say what you mean, or dismiss it:'),
  ].join('\n\n');
}

/** What the user answered and dismissed, for a model to read; empty without. */
export function answersBrief(project: Asked): string {
  const items = askedOf(project);
  const answered = items.flatMap(({ question, answer }) =>
    answer === undefined
      ? []
      : [`- ${oneLine(question)}\n${answer.replace(/^/gm, '  ')}`]
  );
  const dismissed = items
    .filter(item => item.dismissed)
    .map(({ question }) => `- ${oneLine(question)}`);
  return [
    ...(answered.length === 0
      ? []
      : [
          `The user answered these questions about it:\n${answered.join('\n')}`,
        ]),
    ...(dismissed.length === 0
      ? []
      : [
          `The user leaves these to you; decide what is sensible, and don't ask:\n${dismissed.join('\n')}`,
        ]),
  ].join('\n\n');
}
