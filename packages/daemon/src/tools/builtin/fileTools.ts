import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import * as fs from 'fs';
import * as path from 'path';
import {
  FsPolicy,
  assertWriteAllowed,
  readFileGuarded,
  resolveInside,
  writeFileGuarded,
  assertNotOfficeWritten,
} from '@ai-office/core/fs-guard';
import { ProjectDocument } from '@ai-office/core/project-document';

/**
 * Creates a sandboxed read_file tool
 * @param rootDirectory The sandbox root directory
 */
export const createReadFileTool = (
  rootDirectory: string,
  policy?: FsPolicy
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
    description: 'Read the contents of a file in the workspace',
    inputSchema,
    outputSchema: z.object({
      content: z.string(),
    }),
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
      const content = readFileGuarded(rootDirectory, fullPath, effective);
      return { content };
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
      content,
      mode,
    }: z.infer<typeof inputSchema>) => {
      const fullPath = resolveInside(rootDirectory, filePath, {
        policy: effective,
        checkExtension: true,
      });
      assertNotOfficeWritten(rootDirectory, fullPath);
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
      writeFileGuarded(rootDirectory, fullPath, content, { append });
      return replaced === undefined
        ? { success: true }
        : {
            success: true,
            note: `Replaced the existing ${filePath}, which had ${replaced} lines. To add to a file, use mode 'append'.`,
          };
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
      if (!fs.statSync(fullPath).isDirectory()) {
        throw new Error(`Not a directory: ${resolvedPath}`);
      }
      const files = fs.readdirSync(fullPath).filter(name => {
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

      if (!content) {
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
