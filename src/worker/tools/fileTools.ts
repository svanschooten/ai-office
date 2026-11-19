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
} from '../../tools/fs-guard';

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
        notFoundMessage: `File not found: ${filePath}`,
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
  });

  return createTool({
    id: 'write_file',
    description: 'Write content to a file in the workspace',
    inputSchema,
    outputSchema: z.object({
      success: z.boolean(),
    }),
    execute: async ({
      path: filePath,
      content,
    }: z.infer<typeof inputSchema>) => {
      const fullPath = resolveInside(rootDirectory, filePath, {
        policy: effective,
        checkExtension: true,
      });
      assertWriteAllowed(
        rootDirectory,
        fullPath,
        Buffer.byteLength(content),
        effective
      );
      writeFileGuarded(rootDirectory, fullPath, content);
      return { success: true };
    },
  });
};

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
  const inputSchema = z.object({
    action: z.enum([
      'read',
      'update_plan',
      'update_todo',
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
    description: 'Read or update the central project document (project.md)',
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

      let fileContent = readFileGuarded(
        rootDirectory,
        projectMdPath,
        undefined
      );

      if (action === 'read') {
        return { content: fileContent };
      }

      if (!content) {
        throw new Error(`Content is required for action: ${action}`);
      }

      if (action === 'update_plan') {
        if (fileContent.includes('## Plan')) {
          fileContent = fileContent.replace(
            /## Plan\r?\n([\s\S]*?)(\r?\n## TODO|$)/,
            `## Plan\n${content}\n\n## TODO`
          );
        } else {
          fileContent += `\n\n## Plan\n${content}`;
        }
      } else if (action === 'update_todo') {
        if (fileContent.includes('## TODO')) {
          fileContent = fileContent.replace(
            /## TODO\r?\n([\s\S]*)$/,
            `## TODO\n${content}`
          );
        } else {
          fileContent += `\n\n## TODO\n${content}`;
        }
      } else if (action === 'update_questions') {
        if (fileContent.includes('## Worker Questions')) {
          fileContent = fileContent.replace(
            /## Worker Questions\r?\n([\s\S]*?)(\r?\n## Answers|$)/,
            `## Worker Questions\n${content}\n\n## Answers`
          );
        } else {
          fileContent += `\n\n## Worker Questions\n${content}`;
        }
      } else if (action === 'update_answers') {
        if (fileContent.includes('## Answers (Fill in here)')) {
          fileContent = fileContent.replace(
            /## Answers \(Fill in here\)\r?\n([\s\S]*?)(\r?\n## Team Proposal|$)/,
            `## Answers (Fill in here)\n${content}\n\n## Team Proposal`
          );
        } else {
          fileContent += `\n\n## Answers (Fill in here)\n${content}`;
        }
      }

      writeFileGuarded(rootDirectory, projectMdPath, fileContent);
      return { success: true };
    },
  });
};
