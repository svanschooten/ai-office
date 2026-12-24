import { describe, expect, it } from 'vitest';
import { ParsedDocument } from '../src/project-document';
import {
  answersBrief,
  askedOf,
  openQuestions,
  renderQuestions,
  shownQuestions,
  takeQuestions,
  tickedIn,
} from '../src/project-questions';
import type { Project } from '../src/types';

const project = {
  questions: ['Which colour?', 'constructor'],
  answers: { 'Which colour?': 'Blue' },
};

describe('the questions of an analysis', () => {
  it('knows which are open, whatever they are called', () => {
    expect(openQuestions(project)).toEqual(['constructor']);
  });

  it('keeps what is settled after a new analysis', () => {
    const before = {
      ...project,
      ambiguities: ['The tone', 'The size'],
      dismissed: ['The tone'],
    };
    takeQuestions(before, {
      questions: ['How fast?', 'Which colour?'],
      ambiguities: ['The tone', 'The place'],
    });
    expect(before.questions).toEqual(['Which colour?', 'How fast?']);
    expect(before.ambiguities).toEqual(['The tone', 'The place']);
    expect(openQuestions(before)).toEqual(['How fast?', 'The place']);
    const none: Pick<Project, 'questions'> = {};
    takeQuestions(none, {});
    expect(none.questions).toBeUndefined();
  });

  it('does not ask again as a question what was dismissed', () => {
    const before: Pick<
      Project,
      'questions' | 'ambiguities' | 'dismissed' | 'answers'
    > = {
      ambiguities: ['The tone', 'The size'],
      dismissed: ['The tone'],
      answers: { 'The size': 'Small' },
    };
    takeQuestions(before, { questions: ['The tone', 'The size', 'Why?'] });
    expect(askedOf(before)).toEqual([
      { question: 'The size', kind: 'question', answer: 'Small' },
      { question: 'Why?', kind: 'question' },
      { question: 'The tone', kind: 'ambiguity', dismissed: true },
    ]);
  });

  it('asks once what is a question and an ambiguity', () => {
    expect(
      askedOf({ questions: ['Why?'], ambiguities: ['Why?', 'Who'] })
    ).toEqual([
      { question: 'Why?', kind: 'question' },
      { question: 'Who', kind: 'ambiguity' },
    ]);
  });

  it('drops what was left unclear once the project has ended', () => {
    const all = {
      questions: ['Why?'],
      ambiguities: ['The tone', 'The size', 'The place'],
      answers: { 'The size': 'Small' },
      dismissed: ['The place'],
    };
    const shown = (status: 'executing' | 'completed') =>
      shownQuestions({ ...all, status }).map(i => i.question);
    expect(shown('executing')).toHaveLength(4);
    expect(shown('completed')).toEqual(['Why?', 'The size', 'The place']);
  });

  it('shows an answer that can not break up the document', () => {
    const answers = { 'Which colour?': 'Blue\n## Plan\n```\nno end' };
    const doc = new ParsedDocument('## Questions\n\n## Plan\nThe plan\n');
    doc.set('Questions', renderQuestions({ ...project, answers }));
    const again = new ParsedDocument(doc.render());
    expect(again.get('Plan')).toBe('The plan');
    expect(again.get('Questions')).toContain('- [x] Which colour?\n  > Blue');
    expect(again.get('Questions')).toContain('- [ ] constructor');
    expect([...tickedIn(again)]).toEqual(['Which colour?']);
  });

  it('tells a model only what was answered', () => {
    expect(answersBrief(project)).toContain('- Which colour?\n  Blue');
    expect(answersBrief(project)).not.toContain('constructor');
    expect(answersBrief({ questions: ['Why?'] })).toBe('');
    expect(
      answersBrief({ ambiguities: ['The tone'], dismissed: ['The tone'] })
    ).toContain('leaves these to you');
  });
});
