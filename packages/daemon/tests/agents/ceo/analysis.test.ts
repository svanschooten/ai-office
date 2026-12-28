/**
 * The CEO's project analysis, against a fake model backend: what the
 * request offers the model, and that its answer is taken.
 */
import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  ParsedDocument,
  ProjectDocument,
} from '@svanschooten/ai-office-core/project-document';
import { BackendLimiters } from '@svanschooten/ai-office-daemon/runtime/backend-limiter';
import { Scheduler } from '../../../src/runtime/scheduler';
import {
  createTestCEO,
  createTestOffice,
  positionsOf,
} from '../../../../../tests/helpers/office';
import {
  fakeBackend,
  type FakeBackend,
  type FakeReply,
} from '../../../../../tests/helpers/fake-backend';

const ANALYSIS = {
  formal_name: 'Website',
  details: 'A website',
  subprojects: [],
  team_composition: [{ position_id: 'coder', count: 1, reason: 'code' }],
  complexity_estimate: 'low',
};

describe("the CEO's project analysis", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-analysis-'));
  const closers: Array<() => Promise<unknown>> = [];

  afterEach(async () => {
    for (const close of closers.splice(0).reverse()) await close();
  });

  /**
   * Analyse one project; `type` is the backend type the CEO sees. The model
   * gives the replies in turn, and the last one from then on.
   */
  const analyse = async (type: string, ...replies: FakeReply[]) => {
    const backend = await fakeBackend();
    backend.reply = () =>
      replies[Math.min(backend.requests.length, replies.length) - 1]!;
    return analyseOn(backend, type);
  };

  const analyseOn = async (
    backend: FakeBackend,
    type: string,
    limits: { rpm?: number } = {},
    maxTeam?: number
  ) => {
    const office = createTestOffice();
    const ceo = createTestCEO(office, {
      scheduler: new Scheduler({
        limiters: new BackendLimiters(() => limits),
      }),
      positions: positionsOf(
        {
          id: 'coder',
          name: 'Coder',
          description: 'Writes code',
          tools: { allowed: ['read_file', 'write_file'] },
        } as never,
        {
          id: 'manager',
          name: 'Operations Manager',
          description: 'Coordinates several teams',
        } as never
      ),
      models: (id, model) => ({ ...backend.models(id, model), type }),
      globalConfig: { max_workers_per_team: maxTeam } as never,
    });
    closers.push(
      () => backend.close(),
      () => office.close(),
      () => ceo.stop()
    );
    await ceo.start();
    const { projectId } = await ceo.projects.submitProject({
      description: 'A website',
      rootDirectory: root,
    });
    await ceo.waitForQueue();
    return {
      backend,
      ceo,
      project: ceo.projects.getProject(projectId),
    };
  };

  const submit = (analysis: unknown): FakeReply => ({
    text: '',
    tool: { name: 'submit_analysis', arguments: analysis },
  });
  const text = (analysis: unknown): FakeReply => ({
    text: JSON.stringify(analysis),
  });

  // Asked for JSON without a tool, a small local model reasoned until its
  // answer was cut off, and the project failed
  it.each(['openai-compatible', 'ollama'])(
    'has a local model hand it in with a tool, in one call (%s)',
    async type => {
      const { backend, project } = await analyse(type, submit(ANALYSIS));

      expect(backend.requests).toHaveLength(1);
      expect(backend.requests[0]!.messages).toContain('A website');
      // Only the tool that ends the work: one that looks something up was
      // called step after step
      expect(backend.requests[0]!.tools).toEqual(['submit_analysis']);
      expect(
        (backend.requests[0]!.schemas.submit_analysis as { required: string[] })
          .required
      ).toEqual(Object.keys(ANALYSIS));
      // Taken: named from the answer, with a team proposed
      expect(project?.name).toBe('Website');
      expect(project?.status).toBe('proposed');
    }
  );

  it('offers no tools on OpenAI, and takes the JSON answer', async () => {
    const { backend, project } = await analyse('openai', text(ANALYSIS));

    expect(backend.requests).toHaveLength(1);
    expect(backend.requests[0]!.tools).toEqual([]);
    expect(project?.name).toBe('Website');
    expect(project?.status).toBe('proposed');
  });

  it('takes an analysis a local model writes as text instead', async () => {
    const { backend, project } = await analyse('openai-compatible', {
      text: `Here it is:\n\`\`\`json\n${JSON.stringify(ANALYSIS)}\n\`\`\``,
    });

    expect(backend.requests).toHaveLength(1);
    expect(project?.status).toBe('proposed');
  });

  it('lets the model correct a call that misses fields', async () => {
    const { backend, project } = await analyse(
      'openai-compatible',
      submit({ formal_name: 'Website' }),
      submit(ANALYSIS)
    );

    expect(backend.requests).toHaveLength(2);
    expect(backend.requests[1]!.messages).toContain('team_composition');
    expect(project?.status).toBe('proposed');
  });

  it('asks again about a position that does not exist', async () => {
    const { backend, project } = await analyse(
      'openai-compatible',
      submit({
        ...ANALYSIS,
        team_composition: [{ position_id: 'pilot', count: 1, reason: 'fly' }],
      }),
      submit(ANALYSIS)
    );

    expect(backend.requests).toHaveLength(2);
    expect(backend.requests[1]!.messages).toContain('pilot');
    // Nor is it told of one it may not propose
    expect(backend.requests[1]!.messages).toContain(
      'Available position IDs are: coder.'
    );
    expect(project?.status).toBe('proposed');
  });

  describe('a team of only the operations manager', () => {
    const onlyManager = submit({
      ...ANALYSIS,
      team_composition: [{ position_id: 'manager', count: 1, reason: 'lead' }],
    });
    const teamOf = async (...replies: FakeReply[]) => {
      const { backend, ceo, project } = await analyse(
        'openai-compatible',
        ...replies
      );
      expect(backend.requests).toHaveLength(2);
      expect(backend.requests[1]!.messages).toContain('Choose from: coder');
      const { slots } = await ceo.proposals.getTeamProposal(project!.id);
      return slots.map(slot => slot.template_id);
    };

    it('is asked for again, with someone to do the work', async () => {
      expect(await teamOf(onlyManager, submit(ANALYSIS))).toEqual([
        'project-manager',
        'coder',
      ]);
    });

    it('is left to the user when it stays so', async () => {
      expect(await teamOf(onlyManager)).toEqual(['project-manager']);
    });
  });

  describe('the size of the team', () => {
    const coders = (count: number) =>
      submit({
        ...ANALYSIS,
        team_composition: [{ position_id: 'coder', count, reason: 'code' }],
      });
    const analyseWith = async (max: number, ...replies: FakeReply[]) => {
      const backend = await fakeBackend();
      backend.reply = () =>
        replies[Math.min(backend.requests.length, replies.length) - 1]!;
      const { ceo, project } = await analyseOn(
        backend,
        'openai-compatible',
        {},
        max
      );
      const proposal = await ceo.proposals.getTeamProposal(project!.id);
      return { backend, project, size: proposal.slots.length };
    };

    it('says how large it may be, and takes one that fits', async () => {
      const { backend, size } = await analyseWith(3, coders(2));

      expect(backend.requests).toHaveLength(1);
      expect(backend.requests[0]!.messages).toContain('at most 3 members');
      expect(size).toBe(3);
    });

    it('asks again about one that is too large with its manager', async () => {
      const { backend, size } = await analyseWith(3, coders(3), coders(2));

      expect(backend.requests).toHaveLength(2);
      expect(backend.requests[1]!.messages).toContain('The team has 4 members');
      expect(size).toBe(3);
    });

    it('leaves one that stays too large to the user', async () => {
      const { backend, project, size } = await analyseWith(3, coders(3));

      expect(backend.requests).toHaveLength(2);
      expect(project?.status).toBe('proposed');
      expect(size).toBe(4);
    });

    const nothing: FakeReply = { text: 'Sure!' };
    it.each([
      ['that follow', [coders(3), nothing]],
      ['before it', [nothing, nothing, coders(3)]],
    ])(
      'keeps one that is too large when the answers %s are no use',
      async (_, replies) => {
        const { backend, project, size } = await analyseWith(3, ...replies);

        expect(backend.requests).toHaveLength(3);
        expect(project?.status).toBe('proposed');
        expect(size).toBe(4);
      }
    );
  });

  it('fails the project when nothing usable is handed in', async () => {
    const { project } = await analyse('openai-compatible', { text: 'Sure!' });

    expect(project?.status).toBe('failed');
  });

  it('gives a project its team when only the second analysis works', async () => {
    const { backend, ceo, project } = await analyse('openai-compatible', {
      text: 'Sure!',
    });
    expect(ceo.projects.getProjectTeam(project!.id)).toBeUndefined();

    backend.reply = () => submit(ANALYSIS);
    await ceo.projects.reEvaluateProject(project!.id);
    await ceo.waitForQueue();

    expect(project?.status).toBe('proposed');
    expect(project?.name).toBe('Website');
    expect(ceo.projects.getProjectTeam(project!.id)?.status).toBe('proposed');
  });

  it('keeps the plan and names the project anew when analysed again', async () => {
    const { backend, ceo, project } = await analyse(
      'openai-compatible',
      submit(ANALYSIS)
    );
    const document = new ProjectDocument(root);
    await document.update(doc => doc.set('Plan', '1. Start small'));

    backend.reply = () =>
      submit({ ...ANALYSIS, formal_name: 'Web shop', details: 'With a till' });
    await ceo.projects.reEvaluateProject(
      project!.id,
      undefined,
      'Add someone who tests'
    );
    await ceo.waitForQueue();

    expect(backend.requests.at(-1)!.messages).toContain(
      'Add someone who tests'
    );
    expect(project?.name).toBe('Web shop');
    expect(project?.details).toBe('With a till');
    const doc = new ParsedDocument((await document.read())!);
    expect(doc.get('Details')).toBe('With a till');
    expect(doc.get('Plan')).toBe('1. Start small');
  });

  it('keeps the name the user gave, also one given later', async () => {
    const { backend, ceo, project } = await analyse(
      'openai-compatible',
      submit(ANALYSIS)
    );
    const { id } = project!;
    const again = async (formal_name: string) => {
      backend.reply = () => submit({ ...ANALYSIS, formal_name });
      await ceo.projects.reEvaluateProject(id);
      await ceo.waitForQueue();
      const doc = await new ProjectDocument(root).read();
      return [project!.name, doc!.split('\n')[0]];
    };

    // The CEO's own name for it may change
    expect(await again('Web shop')).toEqual([
      'Web shop',
      '# Project: Web shop',
    ]);
    await ceo.projects.updateProject(id, { name: 'Mine' });
    expect(await again('Shop')).toEqual(['Mine', '# Project: Mine']);
    // Also after the CEO came up with the same one
    expect(await again('Mine')).toEqual(['Mine', '# Project: Mine']);
    expect(await again('Mine too')).toEqual(['Mine', '# Project: Mine']);
  });

  it('takes null in JSON as text for a field that is left out', async () => {
    const { backend, project } = await analyse(
      'openai-compatible',
      text({ ...ANALYSIS, questions: null, workstreams: null })
    );

    expect(backend.requests).toHaveLength(1);
    expect(project?.status).toBe('proposed');
  });

  it('says which field JSON as text lacks', async () => {
    const { backend, project } = await analyse(
      'openai-compatible',
      text({ ...ANALYSIS, complexity_estimate: undefined }),
      submit(ANALYSIS)
    );

    expect(backend.requests).toHaveLength(2);
    expect(backend.requests[1]!.messages).toContain(
      'Your analysis was not valid: complexity_estimate'
    );
    expect(project?.status).toBe('proposed');
  });

  it('asks a model that takes no tools for JSON instead', async () => {
    const backend = await fakeBackend();
    backend.reply = request =>
      request.tools.length > 0
        ? { status: 400, error: 'library/gemma3:4b does not support tools' }
        : text(ANALYSIS);
    const { project } = await analyseOn(backend, 'ollama');

    expect(backend.requests.map(r => r.tools)).toEqual([
      ['submit_analysis'],
      [],
    ]);
    expect(project?.status).toBe('proposed');
  });

  it("keeps to the backend's rate limit between corrections", async () => {
    const backend = await fakeBackend();
    backend.reply = () => submit({ formal_name: 'Website' });
    void analyseOn(backend, 'openai-compatible', { rpm: 1 }).catch(
      () => undefined
    );

    await vi.waitFor(() => expect(backend.requests).toHaveLength(1));
    await new Promise(resolve => setTimeout(resolve, 500));
    expect(backend.requests).toHaveLength(1);
  });
});
