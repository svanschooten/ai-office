/**
 * Lessons (ADR-025): what earlier reviews taught, one line each, by the
 * position they are for. They are kept in a playbook with the id `lessons`,
 * the office's or a project's, so they can be read and edited as a file:
 *
 * ```markdown
 * ## coder
 *
 * - Sort a copy of an array, not the caller's. <!-- 2026-12-22 -->
 * ```
 *
 * A comment says where a lesson comes from. Everything else in the file is
 * left as it is. The last lesson of a position is its newest.
 */

import { createHash } from 'crypto';
import * as path from 'path';
import * as yaml from 'yaml';
import { ConflictError, NotFoundError, ValidationError } from '../errors';
import type { PlaybookEntry, PlaybookRegistry } from './playbooks';

/** The playbook that holds the lessons. */
export const LESSONS_PLAYBOOK = 'lessons';

/** Longest lesson: every task for its position carries it. */
export const MAX_LESSON_CHARS = 300;

const NEW_FILE = {
  title: 'Lessons from reviews',
  when: 'Before you start a task, for what earlier reviews taught',
  body: "What earlier reviews taught, by position. A task brings its owner's.",
};

/** `user` for the office's own lessons. */
export type LessonLevel = 'user' | 'project';

export interface Lesson {
  /** From its level, position and text: an edited lesson has another. */
  id: string;
  position: string;
  text: string;
  /** Where it comes from, as the file says. */
  source?: string | undefined;
  level: LessonLevel;
  file: string;
  /** Whether workers get it; false for one past the limit. */
  used: boolean;
}

interface Line {
  position: string;
  text: string;
  source?: string | undefined;
  /** Its lines in the text, `end` not included. */
  start: number;
  end: number;
}

/** What a change did, for the event log. */
export interface LessonChange {
  lesson: Lesson;
  /** The lessons that went, or the old text of an edited one. */
  was: Lesson[];
}

/** The lessons in a playbook's text. */
export function parseLessons(body: string): Line[] {
  const found: Line[] = [];
  let position: string | undefined;
  let open: { start: number; parts: string[] } | undefined;
  const lines = body.split('\n');
  const close = (end: number) => {
    if (open !== undefined && position !== undefined) {
      const raw = open.parts.join(' ');
      const source = cleanSource(/<!--(.*?)-->/.exec(raw)?.[1]);
      const text = raw
        .replace(/<!--.*?-->/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (text !== '') {
        found.push({
          position,
          text,
          source,
          start: open.start,
          end,
        });
      }
    }
    open = undefined;
  };
  lines.forEach((line, i) => {
    const heading = /^#{1,2}\s+(.*?)\s*$/.exec(line);
    const item = /^[-*]\s+(.*)$/.exec(line);
    if (heading !== null) {
      close(i);
      position = line.startsWith('##') ? heading[1] : undefined;
    } else if (item !== null) {
      close(i);
      open = { start: i, parts: [item[1]!] };
    } else if (open !== undefined && /^\s+\S/.test(line)) {
      open.parts.push(line.trim());
    } else {
      close(i);
    }
  });
  close(lines.length);
  return found;
}

function lessonId(level: LessonLevel, position: string, text: string): string {
  return createHash('sha256')
    .update(`${level}\0${position}\0${text}`)
    .digest('hex')
    .slice(0, 8);
}

function render(text: string, source: string | undefined): string {
  return source === undefined ? `- ${text}` : `- ${text} <!-- ${source} -->`;
}

/** A lesson's text as it is kept, or an error that says what is wrong. */
function checkText(value: string): string {
  const text = value.trim();
  const wrong =
    text === ''
      ? 'must not be empty'
      : /[\r\n]/.test(text)
        ? 'must be one line'
        : /<!--|-->/.test(text)
          ? 'must not hold an HTML comment'
          : text.length > MAX_LESSON_CHARS
            ? `is at most ${MAX_LESSON_CHARS} characters; this one has ${text.length}`
            : undefined;
  if (wrong !== undefined) throw new ValidationError('text', wrong);
  return text.replace(/\s+/g, ' ');
}

/** The lessons of the office and its projects. */
export class LessonBook {
  constructor(
    private readonly playbooks: PlaybookRegistry,
    /** Most lessons a position gets. */
    private readonly limit: () => number
  ) {}

  get maxPerPosition(): number {
    return this.limit();
  }

  /**
   * The office's lessons, and with `projectRoot` that project's first, by
   * position. Past the limit, a project's own go before the office's, and
   * new ones before old ones.
   */
  list(projectRoot?: string): Lesson[] {
    const all = [
      ...(projectRoot === undefined ? [] : this.at('project', projectRoot)),
      ...this.at('user'),
    ];
    const positions = [...new Set(all.map(l => l.position))].sort();
    return positions.flatMap(position => {
      const own = all.filter(l => l.position === position);
      const used = new Set(
        (['project', 'user'] as const)
          .flatMap(level => own.filter(l => l.level === level).reverse())
          .slice(0, this.limit())
      );
      return own.map(lesson => ({ ...lesson, used: used.has(lesson) }));
    });
  }

  /** The texts a worker of this position gets. */
  forPosition(position: string, projectRoot?: string): string[] {
    return this.list(projectRoot)
      .filter(l => l.used && l.position === position)
      .map(l => l.text);
  }

  get(id: string, projectRoot?: string): Lesson {
    const found = this.list(projectRoot).find(l => l.id === id);
    if (found === undefined) throw new NotFoundError('Lesson', id);
    return found;
  }

  /**
   * Add a lesson, to the project's own with `projectRoot`. It takes the
   * place of the ones in `replaces`, which makes one lesson of several.
   */
  add(
    lesson: {
      position: string;
      text: string;
      source?: string | undefined;
      replaces?: readonly string[] | undefined;
    },
    projectRoot?: string
  ): LessonChange {
    const text = checkText(lesson.text);
    const { position } = lesson;
    const level = projectRoot === undefined ? 'user' : 'project';
    this.fresh(level, projectRoot);
    const was = [...new Set(lesson.replaces ?? [])].map(id =>
      this.get(id, projectRoot)
    );
    for (const old of was) {
      if (old.level !== level || old.position !== position) {
        throw new ValidationError(
          'replaces',
          `${old.id} is a lesson of ${old.level === 'user' ? 'the office' : 'the project'} for ${old.position}; a lesson takes the place of ones for the same position, in the same list`
        );
      }
    }
    const before = this.at(level, projectRoot).filter(
      l => l.position === position
    );
    const kept = before.filter(l => !was.some(old => old.id === l.id));
    this.refuseRepeat(kept, text);
    const count = kept.length + 1;
    if (count > this.limit() && count > before.length) {
      throw new ConflictError(
        `${position} has ${before.length} lessons, and ${this.limit()} is the most (lessons.max_per_position). Replace, merge or remove one first`
      );
    }
    const { body, ...file } = this.file(level, projectRoot);
    const lines = without(body, was);
    const items = parseLessons(lines.join('\n')).filter(
      l => l.position === position
    );
    const line = render(text, cleanSource(lesson.source));
    const heading = lines.findIndex(l => headingOf(l) === position);
    if (items.length > 0) {
      lines.splice(items.at(-1)!.end, 0, line);
    } else if (heading >= 0) {
      lines.splice(heading + 1, 0, '', line);
    } else {
      lines.push('', `## ${position}`, '', line);
    }
    this.save({ ...file, body: lines.join('\n') }, projectRoot);
    return {
      lesson: this.get(lessonId(level, position, text), projectRoot),
      was,
    };
  }

  /** Change a lesson's text; it keeps its place and its source. */
  edit(id: string, value: string, projectRoot?: string): LessonChange {
    const text = checkText(value);
    const old = this.current(id, projectRoot);
    const root = old.level === 'project' ? projectRoot : undefined;
    if (old.text === text) return { lesson: old, was: [] };
    this.refuseRepeat(
      this.at(old.level, root).filter(l => l.position === old.position),
      text
    );
    const { body, ...file } = this.file(old.level, root);
    const lines = body.split('\n');
    const at = parseLessons(body).find(
      l => l.position === old.position && l.text === old.text
    )!;
    lines.splice(at.start, at.end - at.start, render(text, old.source));
    this.save({ ...file, body: lines.join('\n') }, root);
    return {
      lesson: this.get(lessonId(old.level, old.position, text), projectRoot),
      was: [old],
    };
  }

  remove(id: string, projectRoot?: string): Lesson {
    const old = this.current(id, projectRoot);
    const root = old.level === 'project' ? projectRoot : undefined;
    const { body, ...file } = this.file(old.level, root);
    this.save({ ...file, body: without(body, [old]).join('\n') }, root);
    return old;
  }

  /** A lesson as its file has it now, which can be changed. */
  private current(id: string, projectRoot?: string): Lesson {
    this.playbooks.refresh();
    const found = this.get(id, projectRoot);
    this.fresh(found.level, projectRoot);
    return found;
  }

  /** Read the files again, and refuse to write over one that is broken. */
  private fresh(level: LessonLevel, projectRoot?: string): void {
    // A project's folder is read when first asked for
    this.playbooks.find(LESSONS_PLAYBOOK, projectRoot);
    this.playbooks.refresh();
    const broken = this.playbooks
      .invalidFiles(projectRoot)
      .find(
        f =>
          f.level === level &&
          path.basename(f.file) === `${LESSONS_PLAYBOOK}.md`
      );
    if (broken !== undefined) {
      throw new ConflictError(
        `${broken.file} is not valid, and a change would lose what is in it: ${broken.error}. Mend it first`
      );
    }
  }

  private refuseRepeat(lessons: readonly Lesson[], text: string): void {
    const same = lessons.find(l => l.text.toLowerCase() === text.toLowerCase());
    if (same !== undefined) {
      throw new ConflictError(`Lesson ${same.id} says this already`);
    }
  }

  private entry(
    level: LessonLevel,
    projectRoot?: string
  ): PlaybookEntry | undefined {
    const found = this.playbooks.find(
      LESSONS_PLAYBOOK,
      level === 'project' ? projectRoot : undefined
    );
    return found?.level === level ? found : undefined;
  }

  private file(level: LessonLevel, projectRoot?: string) {
    const { title, when, body } =
      this.entry(level, projectRoot)?.config ?? NEW_FILE;
    return { title, when, body };
  }

  private at(level: LessonLevel, projectRoot?: string): Lesson[] {
    const entry = this.entry(level, projectRoot);
    if (entry === undefined) return [];
    const seen = new Set<string>();
    return parseLessons(entry.config.body).flatMap(
      ({ position, text, source }) => {
        const id = lessonId(level, position, text);
        // A line that is in the file twice is one lesson
        if (seen.has(id)) return [];
        seen.add(id);
        return [
          { id, position, text, source, level, file: entry.file, used: true },
        ];
      }
    );
  }

  private save(
    { title, when, body }: { title: string; when: string; body: string },
    projectRoot?: string
  ): void {
    const frontmatter = yaml.stringify(
      { id: LESSONS_PLAYBOOK, title, when },
      { lineWidth: 0 }
    );
    this.playbooks.save(`---\n${frontmatter}---\n\n${body.trim()}\n`, {
      ...(projectRoot === undefined ? {} : { projectRoot }),
      overwrite: true,
    });
  }
}

function headingOf(line: string): string | undefined {
  return /^##\s+(.*?)\s*$/.exec(line)?.[1];
}

function cleanSource(source: string | undefined): string | undefined {
  const text = source
    ?.replace(/<!--|-->/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text === '' ? undefined : text;
}

/** The lines of a text without these lessons. */
function without(body: string, gone: readonly Lesson[]): string[] {
  const lines = body.split('\n');
  const items = parseLessons(body).filter(l =>
    gone.some(g => g.position === l.position && g.text === l.text)
  );
  for (const { start, end } of items.reverse()) {
    lines.splice(start, end - start);
  }
  return lines;
}
