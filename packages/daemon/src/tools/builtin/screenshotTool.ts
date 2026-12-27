import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import * as fs from 'fs';
import * as path from 'path';
import { AIOfficeError } from '@svanschooten/ai-office-core/errors';
import {
  DEFAULT_MAX_FILE_BYTES,
  FsPolicy,
  assertNotOfficeWritten,
  assertWriteAllowed,
  resolveInside,
} from '@svanschooten/ai-office-core/fs-guard';
import type { RunResult } from '../../runtime/execution/types';
import { ExecutionToolOptions, sandboxRequest } from './codeTools';
import { MAX_IMAGE_BYTES, type ImageViewer } from './fileTools';
import { SCREENSHOT_SCRIPT, type ScreenshotOrder } from './screenshot-script';

/** The tallest picture of a whole page: of a taller one little can be read. */
const MAX_HEIGHT = 4000;

/** What the script prints. The page had a hand in it, so it is checked. */
const ReportSchema = z.union([
  z.object({ error: z.string() }),
  z.object({
    title: z.string(),
    width: z.number(),
    height: z.number(),
    page_height: z.number(),
    problems: z.array(z.string()),
    note: z.string().optional(),
  }),
]);

/**
 * Creates a tool that opens a page of the project in a browser in the sandbox
 * and saves a picture of it in the project, for `read_file` to show.
 * @param options The sandbox, with an image that has Node.js and a Chromium
 * @param images Whether the worker can look at the picture itself
 * @param worker Names its pictures: workers share the project's folder
 */
export const createScreenshotTool = (
  options: ExecutionToolOptions,
  policy: FsPolicy,
  images?: ImageViewer,
  worker = 'page'
) => {
  const root = options.workspace;
  const usual = `screenshots/${worker.replace(/[^\w-]/g, '_')}.png`;
  const inputSchema = z.object({
    page: z
      .string()
      .describe(
        "The page to open, from the site's folder: `index.html`, or a route such as `/about`"
      ),
    folder: z
      .string()
      .optional()
      .describe(
        "The site's folder, which its `/` stands for, such as `dist` for a built app; the project folder by default"
      ),
    save_as: z
      .string()
      .regex(/\.png$/i, 'must end in .png')
      .optional()
      .describe(
        `Where to save it, from the project root; \`${usual}\` by default. An existing file is replaced.`
      ),
    width: z
      .number()
      .int()
      .min(200)
      .max(2560)
      .optional()
      .describe('Of the window; 1280 by default, 390 for a phone'),
    height: z
      .number()
      .int()
      .min(200)
      .max(2560)
      .optional()
      .describe('Of the window; 800 by default'),
    full_page: z
      .boolean()
      .optional()
      .describe(
        `The whole page, up to ${MAX_HEIGHT} pixels, not only what fits the window`
      ),
  });

  return createTool({
    id: 'take_screenshot',
    description:
      'Open a web page of the project in a browser and save a picture of it, to look at with read_file. Also tells what went wrong on the page: errors of its scripts and files that are missing. It serves files as they are: build an app that needs building first.',
    inputSchema,
    outputSchema: z.object({
      saved: z.string(),
      size: z.string(),
      title: z.string(),
      problems: z.array(z.string()),
      note: z.string().optional(),
    }),
    execute: async (
      {
        page,
        folder = '.',
        save_as: save = usual,
        width = 1280,
        height = 800,
        full_page: full = false,
      }: z.infer<typeof inputSchema>,
      context?: { abortSignal?: AbortSignal | undefined }
    ) => {
      if (/^[a-z]+:/i.test(page)) {
        throw new AIOfficeError(
          'Only a page of the project can be opened: give its file or route, not a full address'
        );
      }
      const site = resolveInside(root, folder, {
        mustExist: true,
        notFoundMessage: `Folder not found: ${folder}`,
        policy,
      });
      const target = resolveInside(root, save, {
        policy,
        checkExtension: true,
      });
      assertNotOfficeWritten(root, target);
      const maxBytes = Math.min(
        MAX_IMAGE_BYTES,
        policy.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
      );
      assertWriteAllowed(root, target, maxBytes, policy);

      const real = fs.realpathSync(root);
      const order: ScreenshotOrder = {
        folder: path.relative(real, site),
        page: `/${page.replace(/^(\.?\/)+/, '')}`,
        save: path.relative(real, target),
        width,
        height,
        full,
        maxHeight: MAX_HEIGHT,
        maxBytes,
      };
      const result = await options.runner.run({
        cmd: 'node',
        args: ['-', JSON.stringify(order)],
        stdin: SCREENSHOT_SCRIPT,
        ...sandboxRequest(options, context?.abortSignal),
      });
      const report = reportOf(result);
      if (report === undefined || 'error' in report) {
        throw new AIOfficeError(
          report === undefined
            ? whyNot(result, options)
            : reason(report.error, options, page, folder)
        );
      }
      const notes = [
        report.note,
        full && report.page_height > MAX_HEIGHT
          ? `The page is ${report.page_height} pixels tall; only the first ${MAX_HEIGHT} are in the picture`
          : undefined,
        images === undefined || images.model() !== undefined
          ? "Your model can't see images: go by the problems, and don't guess what the page looks like"
          : undefined,
      ].filter(note => note !== undefined);
      return {
        saved: save,
        size: `${report.width} x ${report.height} pixels`,
        title: report.title,
        problems: report.problems,
        ...(notes.length === 0 ? {} : { note: `${notes.join('. ')}.` }),
      };
    },
  });
};

function reportOf(result: RunResult): z.infer<typeof ReportSchema> | undefined {
  try {
    const last = result.stdout.trim().split('\n').at(-1) ?? '';
    return ReportSchema.parse(JSON.parse(last));
  } catch {
    return undefined;
  }
}

/** Why the script got nowhere. */
function whyNot(result: RunResult, options: ExecutionToolOptions): string {
  if (result.timedOut) {
    return `The page took longer than ${options.timeoutMs / 1000} seconds. Does a script on it never end?`;
  }
  if (result.exitCode === 127 || /ENOENT|execvp/.test(result.stderr)) {
    return noBrowser(options);
  }
  return `No screenshot: ${result.stderr.trim().slice(-500) || 'the browser gave no answer'}`;
}

function reason(
  error: string,
  options: ExecutionToolOptions,
  page: string,
  folder: string
): string {
  if (error === 'NO_BROWSER') return noBrowser(options);
  if (error === 'NO_PAGE') {
    return `There is no ${page} in ${folder === '.' ? 'the project folder' : folder}. \`page\` starts from \`folder\`.`;
  }
  return error;
}

/** For the user, who alone can change it. */
function noBrowser({ runner, image }: ExecutionToolOptions): string {
  return `The sandbox can't take screenshots: it needs Node.js and Chromium ${
    runner.kind === 'bwrap'
      ? 'installed under /usr on this machine'
      : `in ${image ?? 'its image'}, which \`execution.browser_image\` in config.yaml sets`
  }. Go on without, and say so in your hand-in.`;
}
