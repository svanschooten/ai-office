import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readImage } from '@svanschooten/ai-office-core/images';
import { createScreenshotTool } from '../../../src/tools/builtin/screenshotTool';
import { spawnBounded } from '../../../src/runtime/execution/process';
import { ContainerRunner } from '../../../src/runtime/execution/container-runner';
import type {
  ExecutionRunner,
  RunRequest,
  RunResult,
} from '../../../src/runtime/execution/types';
import { execConfig, tempDir } from '../../runtime/execution/helpers';

let root: string;
beforeEach(() => {
  root = tempDir('screenshot');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
};
const seeing = { model: () => undefined, show: () => undefined };
const toolOn = (runner: ExecutionRunner, images = seeing, policy = {}) =>
  createScreenshotTool(
    { runner, workspace: root, timeoutMs: 60_000, image: 'browser:1' },
    policy,
    images
  );
type Input = Parameters<ReturnType<typeof toolOn>['execute']>[0];

describe('take_screenshot', () => {
  const report = {
    title: 'Home',
    width: 1280,
    height: 800,
    page_height: 900,
    problems: [],
  };
  const answering = (stdout: string, rest: Partial<RunResult> = {}) => {
    const run = vi.fn<(request: RunRequest) => Promise<RunResult>>(
      async () => ({
        stdout,
        stderr: '',
        exitCode: 0,
        truncated: false,
        timedOut: false,
        ...rest,
      })
    );
    return { run, runner: { kind: 'docker', run } as ExecutionRunner };
  };

  it('runs in the browser image, on the folder and page asked for', async () => {
    fs.mkdirSync(path.join(root, 'dist'));
    const { run, runner } = answering(`noise\n${JSON.stringify(report)}\n`);
    const result = await toolOn(runner).execute({
      page: './about',
      folder: 'dist',
      width: 390,
    });
    expect(result).toEqual({
      saved: 'screenshots/page.png',
      size: '1280 x 800 pixels',
      title: 'Home',
      problems: [],
    });
    const request = run.mock.calls[0]![0];
    expect(request).toMatchObject({ cmd: 'node', image: 'browser:1' });
    expect(JSON.parse(request.args![1]!)).toMatchObject({
      folder: 'dist',
      page: '/about',
      save: 'screenshots/page.png',
      width: 390,
      height: 800,
      full: false,
    });
  });

  it("keeps workers' pictures apart, as they share the folder", async () => {
    const { run, runner } = answering(JSON.stringify(report));
    const saved = async (worker: string) => {
      const result = await createScreenshotTool(
        { runner, workspace: root, timeoutMs: 60_000 },
        {},
        seeing,
        worker
      ).execute({ page: 'index.html' });
      return (result as { saved: string }).saved;
    };
    expect(await saved('worker-1')).toBe('screenshots/worker-1.png');
    expect(await saved('worker-2')).toBe('screenshots/worker-2.png');
    expect(await saved('../x')).toBe('screenshots/___x.png');
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('says so to a model that sees no images', async () => {
    const { runner } = answering(JSON.stringify(report));
    const result = await toolOn(runner, {
      ...seeing,
      model: () => 'tiny on lmstudio',
    }).execute({ page: 'index.html' });
    expect(result).toMatchObject({
      note: expect.stringContaining("can't see"),
    });
  });

  it('stays in the project and out of what is forbidden', async () => {
    const { run, runner } = answering(JSON.stringify(report));
    const tool = toolOn(runner, seeing, { forbiddenPaths: ['secret/'] });
    fs.mkdirSync(path.join(root, 'secret'));
    for (const input of [
      { page: 'https://example.com' },
      { page: 'a.html', folder: '..' },
      { page: 'a.html', folder: 'secret' },
      { page: 'a.html', save_as: '../a.png' },
      { page: 'a.html', save_as: '.git/a.png' },
      { page: 'a.html', save_as: '.ai-office/notes/a.png' },
    ] satisfies Input[]) {
      await expect(
        tool.execute(input),
        JSON.stringify(input)
      ).rejects.toThrow();
    }
    expect(run).not.toHaveBeenCalled();
    expect(
      tool.inputSchema?.safeParse({ page: 'a', save_as: 'a.html' }).success
    ).toBe(false);
  });

  it('says why there is no picture', async () => {
    const said = (stdout: string, rest: Partial<RunResult> = {}) =>
      toolOn(answering(stdout, rest).runner).execute({ page: 'a.html' });
    await expect(said('{"error":"NO_PAGE"}')).rejects.toThrow(
      'There is no a.html in the project folder'
    );
    await expect(said('{"error":"NO_BROWSER"}')).rejects.toThrow(
      /browser:1.*execution\.browser_image/
    );
    await expect(said('', { exitCode: 127 })).rejects.toThrow(/Node\.js/);
    await expect(said('', { timedOut: true })).rejects.toThrow(/60 seconds/);
    await expect(said('', { stderr: 'boom' })).rejects.toThrow('boom');
  });
});

/** The browsers of Playwright, or one on the path: on this machine itself. */
const BROWSERS =
  process.env.PLAYWRIGHT_BROWSERS_PATH ??
  path.join(os.homedir(), '.cache/ms-playwright');
const hostBrowser =
  process.platform === 'linux' &&
  ((fs.existsSync(BROWSERS) &&
    fs.readdirSync(BROWSERS).some(d => d.startsWith('chromium'))) ||
    fs.existsSync('/usr/bin/google-chrome'));
const IN = 'cd "$1" && shift && exec "$@"';
/** No sandbox: only for the pages of this test. */
const onHost: ExecutionRunner = {
  kind: 'bwrap',
  run: ({ cmd, args = [], stdin, workspace, timeoutMs }) =>
    spawnBounded('sh', ['-c', IN, 'sh', workspace, cmd, ...args], {
      stdin,
      timeoutMs,
      maxOutputBytes: 100_000,
      env: {
        PATH: process.env.PATH ?? '',
        HOME: workspace,
        TMPDIR: workspace,
        PLAYWRIGHT_BROWSERS_PATH: BROWSERS,
      },
    }),
};

const IMAGE = execConfig().browser_image;
/** Too large to pull for a test: used where it is already. */
const withImage =
  spawnSync('docker', ['image', 'inspect', IMAGE], { timeout: 15_000 })
    .status === 0;

describe.each([
  ['on this machine', hostBrowser, () => onHost, undefined],
  [
    'in the sandbox',
    withImage,
    () => new ContainerRunner('docker', execConfig()),
    IMAGE,
  ],
] as const)(
  'take_screenshot %s',
  { timeout: 90_000 },
  (_, can, runner, image) => {
    const shoot = (input: Input) =>
      createScreenshotTool(
        { runner: runner(), workspace: root, timeoutMs: 60_000, image },
        {},
        seeing
      ).execute(input);
    const size = (file: string) =>
      readImage(fs.readFileSync(path.join(root, file)));

    it.skipIf(!can)('saves a page and tells what is wrong on it', async () => {
      write(
        'dist/index.html',
        `<!doctype html><title>Shop</title><script type="module" src="/a.js"></script>
       <img src="gone.png"><div style="height:5000px"></div>`
      );
      write('dist/a.js', 'document.title += " open"; undefined.x;');
      const result = await shoot({
        page: '/',
        folder: 'dist',
        save_as: 'shots/home.png',
        full_page: true,
      });
      expect(result).toMatchObject({
        saved: 'shots/home.png',
        title: 'Shop open',
        problems: expect.arrayContaining([
          '404 for /gone.png',
          expect.stringContaining('TypeError'),
        ]),
        note: expect.stringContaining('only the first 4000'),
      });
      expect(size('shots/home.png')).toEqual({
        type: 'image/png',
        width: 1280,
        height: 4000,
      });
    });

    it.skipIf(!can)(
      'shows a route, and no page that is not there',
      async () => {
        write('index.html', '<title>App</title>');
        const result = await shoot({ page: '/about', width: 390, height: 600 });
        expect(result).toMatchObject({
          title: 'App',
          problems: [],
          note: expect.stringContaining('index.html was shown'),
        });
        expect(size('screenshots/page.png')).toMatchObject({
          width: 390,
          height: 600,
        });
        await expect(shoot({ page: 'about.html' })).rejects.toThrow(
          'There is no about.html'
        );
      }
    );
  }
);
