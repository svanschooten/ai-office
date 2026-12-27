/** What the lessons page works out from the lessons and the proposals. Pure. */
import type { Lesson, LessonProposal } from '@svanschooten/ai-office-contract';

/** The most characters a lesson has. */
export const LESSON_LENGTH = 300;

/** As it is written: a lesson is one line. */
export const oneLine = (text: string): string => text.trim().replace(/\s+/g, ' ');

interface PositionLessons {
  position: string;
  lessons: Lesson[];
  /** How many of them workers get. */
  used: number;
}

/** The lessons by position, in the order they come. */
export function byPosition(lessons: readonly Lesson[]): PositionLessons[] {
  const groups = new Map<string, Lesson[]>();
  for (const lesson of lessons) {
    groups.set(lesson.position, [...(groups.get(lesson.position) ?? []), lesson]);
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([position, own]) => ({ position, lessons: own, used: own.filter(l => l.used).length }));
}

/** The lessons one may take the place of: for the same position, in the same list. */
export const inSameList = (lessons: readonly Lesson[], position: string, level: Lesson['level']): Lesson[] =>
  lessons.filter(l => l.position === position && l.level === level);

/** Whether these can be made one: two or more, for one position and in one list. */
export const canMerge = (lessons: readonly Lesson[]): boolean =>
  lessons.length > 1 && inSameList(lessons, lessons[0]!.position, lessons[0]!.level).length === lessons.length;

/**
 * The lesson a proposal changes, among those there are now. `gone` when it
 * was edited or removed since the draft.
 */
export function changes(proposal: LessonProposal, lessons: readonly Lesson[]): Lesson | 'gone' | undefined {
  if (proposal.replaces === undefined) return undefined;
  return lessons.find(l => l.id === proposal.replaces!.id) ?? 'gone';
}
