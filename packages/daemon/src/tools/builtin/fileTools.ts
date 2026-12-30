import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import * as fs from 'fs';
import * as path from 'path';
import { AIOfficeError } from '@svanschooten/ai-office-core/errors';
import {
  FsPolicy,
  assertWriteAllowed,
  listFolderGuarded,
  readBytesGuarded,
  readFileGuarded,
  resolveInside,
  writeFileGuarded,
  assertNotHiddenByLink,
  assertNotOfficeWritten,
} from '@svanschooten/ai-office-core/fs-guard';
import { imageType, readImage } from '@svanschooten/ai-office-core/images';
import { numbered, withoutNumbers } from '../line-numbers';
import { ProjectDocument } from '@svanschooten/ai-office-core/project-document';

/** Whether, and how often, a worker can be shown images. */
export interface ImageViewer {
  /** The model that can't see them; undefined when it can. */
  model(): string | undefined;
  /** An image is about to be shown; throws when it is one too many. */
  show(): void;
}

/**
 * The largest image that is shown: 5 MB as base64, which every provider of
 * Claude takes. Beyond the most pixels a side a request is refused.
 */
export const MAX_IMAGE_BYTES = 3_750_000;
const MAX_IMAGE_SIDE = 8000;

/** What the model is told of an image, once it is one it can be shown. */
function describeImage(
  file: string,
  bytes: Buffer,
  images: ImageViewer | undefined
): string {
  const blind = images === undefined ? 'Your model' : images.model();
  if (images === undefined || blind !== undefined) {
    throw new AIOfficeError(
      `${file} is an image, and ${blind} can't see images. Work from a description of it: look for one in the project's files, or ask for it. Don't guess what it shows.`
    );
  }
  const info = readImage(bytes);
  if (info === undefined) {
    throw new AIOfficeError(`${file} is a damaged or incomplete image`);
  }
  const { type, width, height } = info;
  const size = `${width} x ${height} pixels, ${Math.ceil(bytes.length / 1000)} kB`;
  if (
    bytes.length > MAX_IMAGE_BYTES ||
    Math.max(width, height) > MAX_IMAGE_SIDE
  ) {
    throw new AIOfficeError(
      `${file} is too large to look at (${size}). The most is ${MAX_IMAGE_BYTES / 1000} kB and ${MAX_IMAGE_SIDE} pixels a side: use a smaller copy.`
    );
  }
  images.show();
  return `Image ${path.basename(file)}: ${type}, ${size}`;
}

/**
 * Creates a sandboxed read_file tool
 * @param rootDirectory The sandbox root directory
 * @param images Whether the worker can be shown images; without it, it can't
 */
export const createReadFileTool = (
  rootDirectory: string,
  policy?: FsPolicy,
  images?: ImageViewer
) => {
  // The default forbidden paths apply even when no workspace policy is given.
  const effective: FsPolicy = policy ?? {};
  const inputSchema = z.object({
    path: z
      .string()
      .describe('Relative path to the file from the project root'),
  });

  return createTool({
    id: 'read_file',
    description:
      'Read a file in the workspace. Each line of code comes after its number, as in `12| `, to find the line an error names; the numbers are not in the file. A PNG, JPEG, GIF or WebP image is shown to you as a picture.',
    inputSchema,
    outputSchema: z.object({
      content: z.string(),
      // Bytes, so that marking outside text (ADR-024) leaves them alone
      image: z.custom<Uint8Array>(v => v instanceof Uint8Array).optional(),
    }),
    // A text stays as it is; an image goes along with the line about it
    toModelOutput: ({ content, image }) => {
      if (image === undefined) return undefined;
      const bytes = Buffer.from(image);
      return {
        type: 'content',
        value: [
          { type: 'text', text: content },
          {
            type: 'image-data',
            data: bytes.toString('base64'),
            mediaType: imageType(bytes),
          },
        ],
      };
    },
    execute: async ({ path: filePath }: z.infer<typeof inputSchema>) => {
      const fullPath = resolveInside(rootDirectory, filePath, {
        mustExist: true,
        notFoundMessage:
          path.basename(filePath) === 'project.md'
            ? `File not found: ${filePath}. The project document is read and changed with manage_project_doc`
            : `File not found: ${filePath}`,
        policy: effective,
        checkExtension: true,
      });
      await assertNotHiddenByLink(rootDirectory, fullPath, effective);
      const bytes = readBytesGuarded(rootDirectory, fullPath, effective);
      if (imageType(bytes) !== undefined) {
        return {
          content: describeImage(filePath, bytes, images),
          image: bytes,
        };
      }
      return { content: numbered(filePath, bytes.toString('utf8')) };
    },
  });
};

/**
 * Creates a sandboxed write_file tool
 * @param rootDirectory The sandbox root directory
 */
export const createWriteFileTool = (
  rootDirectory: string,
  policy?: FsPolicy
) => {
  // The default forbidden paths apply even when no workspace policy is given.
  const effective: FsPolicy = policy ?? {};
  const inputSchema = z.object({
    path: z
      .string()
      .describe('Relative path to the file from the project root'),
    content: z.string().describe('Content to write to the file'),
    mode: z
      .enum(['replace', 'append'])
      .optional()
      .describe(
        "'replace' (the default) overwrites the file; 'append' adds to its end"
      ),
  });

  return createTool({
    id: 'write_file',
    description:
      "Write content to a file in the workspace. It replaces the file unless mode is 'append'.",
    inputSchema,
    outputSchema: z.object({
      success: z.boolean(),
      note: z.string().optional(),
    }),
    execute: async ({
      path: filePath,
      content: given,
      mode,
    }: z.infer<typeof inputSchema>) => {
      const fullPath = resolveInside(rootDirectory, filePath, {
        policy: effective,
        checkExtension: true,
      });
      await assertNotHiddenByLink(rootDirectory, fullPath, effective);
      assertNotOfficeWritten(rootDirectory, fullPath);
      const content = withoutNumbers(filePath, given);
      const append = mode === 'append';
      const existingBytes = fs.existsSync(fullPath)
        ? fs.statSync(fullPath).size
        : 0;
      assertWriteAllowed(
        rootDirectory,
        fullPath,
        Buffer.byteLength(content) + (append ? existingBytes : 0),
        effective
      );
      // A small model easily overwrites what it, or a colleague, wrote before
      const replaced =
        append || existingBytes === 0
          ? undefined
          : lineCount(rootDirectory, fullPath, effective);
      writeFileGuarded(rootDirectory, fullPath, content, {
        append,
        policy: effective,
      });
      const notes = [
        ...(replaced === undefined
          ? []
          : [
              `Replaced the existing ${filePath}, which had ${replaced} lines. To add to a file, use mode 'append'.`,
            ]),
        ...(content === given
          ? []
          : ['Left out the line numbers that read_file shows.']),
      ];
      return notes.length === 0
        ? { success: true }
        : { success: true, note: notes.join(' ') };
    },
  });
};

/** The number of lines of a file, if it can be read. */
function lineCount(
  root: string,
  file: string,
  policy: FsPolicy
): number | undefined {
  try {
    return readFileGuarded(root, file, policy).replace(/\n$/, '').split('\n')
      .length;
  } catch {
    return undefined;
  }
}

/**
 * Creates a sandboxed list_files tool
 * @param rootDirectory The sandbox root directory
 */
export const createListFilesTool = (
  rootDirectory: string,
  policy?: FsPolicy
) => {
  // The default forbidden paths apply even when no workspace policy is given.
  const effective: FsPolicy = policy ?? {};
  const inputSchema = z.object({
    path: z
      .string()
      .optional()
      .default('.')
      .describe('Relative path to the directory from the project root'),
  });

  return createTool({
    id: 'list_files',
    description: 'List files in a directory within the workspace',
    inputSchema,
    outputSchema: z.object({
      files: z.array(z.string()),
    }),
    execute: async ({ path: dirPath }: z.input<typeof inputSchema>) => {
      const resolvedPath = dirPath ?? '.';
      const fullPath = resolveInside(rootDirectory, resolvedPath, {
        mustExist: true,
        notFoundMessage: `Directory not found: ${resolvedPath}`,
        policy: effective,
      });
      await assertNotHiddenByLink(rootDirectory, fullPath, effective);
      if (!fs.statSync(fullPath).isDirectory()) {
        throw new Error(`Not a directory: ${resolvedPath}`);
      }
      const files = listFolderGuarded(
        rootDirectory,
        fullPath,
        effective
      ).filter(name => {
        try {
          resolveInside(rootDirectory, path.join(fullPath, name), {
            policy: effective,
          });
          return true;
        } catch {
          return false;
        }
      });
      return { files };
    },
  });
};

/**
 * Creates a tool for workers to read/update the central project document (project.md)
 * @param rootDirectory The sandbox root directory
 */
export const createProjectDocTool = (rootDirectory: string) => {
  const projectDocRelativePath = '.ai-office/project.md';
  const PROJECT_DOC_SECTIONS = {
    update_plan: 'Plan',
    update_questions: 'Worker Questions',
    update_answers: 'Answers (Fill in here)',
  } as const;
  const inputSchema = z.object({
    action: z.enum([
      'read',
      'update_plan',
      'update_questions',
      'update_answers',
    ]),
    content: z
      .string()
      .optional()
      .describe('New content for the specified section'),
  });

  return createTool({
    id: 'manage_project_doc',
    description:
      'Read or update the project document, which read_file and write_file cannot reach',
    inputSchema,
    outputSchema: z.object({
      content: z.string().optional(),
      success: z.boolean().optional(),
    }),
    execute: async ({ action, content }: z.infer<typeof inputSchema>) => {
      // Re-resolve on every call so a symlinked project.md cannot escape.
      // No policy: project.md is forbidden for the generic file tools.
      const projectMdPath = resolveInside(
        rootDirectory,
        projectDocRelativePath,
        {
          mustExist: true,
          notFoundMessage: `Project document not found at ${projectDocRelativePath}`,
        }
      );

      if (action === 'read') {
        // The fd-based guarded read also rejects hard links and huge files.
        return {
          content: readFileGuarded(rootDirectory, projectMdPath, undefined),
        };
      }

      if (content === undefined || content === '') {
        throw new Error(`Content is required for action: ${action}`);
      }

      // ProjectDocument re-checks for symlinks and hard links under its lock,
      // closing the gap between resolveInside above and the write.
      await new ProjectDocument(rootDirectory).update(doc =>
        doc.set(PROJECT_DOC_SECTIONS[action], content)
      );
      return { success: true };
    },
  });
};
