/**
 * The questions the CEO's analysis asks the user, and the user's answers.
 * The answers are kept with the project; `project.md` shows them under each
 * question.
 */
import type { ParsedDocument } from './project-document';
import type { Project } from './types';

type Asked = Pick<Project, 'questions' | 'answers'>;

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

export function openQuestions(project: Asked): string[] {
  return (project.questions ?? []).filter(
    question => answerTo(project, question) === undefined
  );
}

/**
 * The questions after a new analysis: the answered ones stay, with their
 * answers, and what it asks comes after them.
 */
export function questionsAfter(
  project: Asked,
  asked: readonly string[] | undefined
): string[] | undefined {
  const answered = (project.questions ?? []).filter(
    question => answerTo(project, question) !== undefined
  );
  const all = [...new Set([...answered, ...(asked ?? [])])];
  return all.length === 0 ? undefined : all;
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

/**
 * The body of the Questions section. Each answer is quoted, so that no
 * heading or code block in it breaks up the document.
 */
export function renderQuestions(
  project: Asked,
  /** Questions the user ticked by hand, on one line each. */
  ticked: ReadonlySet<string> = new Set()
): string {
  const lines = (project.questions ?? []).map(question => {
    const text = oneLine(question);
    const answer = answerTo(project, question);
    const mark = answer !== undefined || ticked.has(text) ? 'x' : ' ';
    return [
      `- [${mark}] ${text}`,
      ...(answer === undefined
        ? []
        : answer.split('\n').map(line => `  > ${line}`.trimEnd())),
    ].join('\n');
  });
  return `Please answer these questions to clarify the project:\n\n${lines.join('\n')}`;
}

/** What the user answered, for a model to read; empty without answers. */
export function answersBrief(project: Asked): string {
  const answered = (project.questions ?? []).flatMap(question => {
    const answer = answerTo(project, question);
    return answer === undefined
      ? []
      : [`- ${oneLine(question)}\n${answer.replace(/^/gm, '  ')}`];
  });
  return answered.length === 0
    ? ''
    : `The user answered these questions about it:\n${answered.join('\n')}`;
}
