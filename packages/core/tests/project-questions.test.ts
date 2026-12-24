import { describe, expect, it } from 'vitest';
import { ParsedDocument } from '../src/project-document';
import {
  answersBrief,
  openQuestions,
  questionsAfter,
  renderQuestions,
  tickedIn,
} from '../src/project-questions';

const project = {
  questions: ['Which colour?', 'constructor'],
  answers: { 'Which colour?': 'Blue' },
};

describe('the questions of an analysis', () => {
  it('knows which are open, whatever they are called', () => {
    expect(openQuestions(project)).toEqual(['constructor']);
  });

  it('keeps the answered ones after a new analysis', () => {
    expect(questionsAfter(project, ['How fast?', 'Which colour?'])).toEqual([
      'Which colour?',
      'How fast?',
    ]);
    expect(questionsAfter({}, undefined)).toBeUndefined();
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
  });
});
