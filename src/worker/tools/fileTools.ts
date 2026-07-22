import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Creates a sandboxed read_file tool
 * @param rootDirectory The sandbox root directory
 */
export const createReadFileTool = (rootDirectory: string) => {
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
      const fullPath = path.resolve(rootDirectory, filePath);
      if (!fullPath.startsWith(path.resolve(rootDirectory))) {
        throw new Error('Access denied: Path is outside the sandbox');
      }
      if (!fs.existsSync(fullPath)) {
        throw new Error(`File not found: ${filePath}`);
      }
      const content = fs.readFileSync(fullPath, 'utf8');
      return { content };
    },
  });
};

/**
 * Creates a sandboxed write_file tool
 * @param rootDirectory The sandbox root directory
 */
export const createWriteFileTool = (rootDirectory: string) => {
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
      const fullPath = path.resolve(rootDirectory, filePath);
      if (!fullPath.startsWith(path.resolve(rootDirectory))) {
        throw new Error('Access denied: Path is outside the sandbox');
      }

      const dir = path.dirname(fullPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }

      fs.writeFileSync(fullPath, content);
      return { success: true };
    },
  });
};

/**
 * Creates a sandboxed list_files tool
 * @param rootDirectory The sandbox root directory
 */
export const createListFilesTool = (rootDirectory: string) => {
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
      const fullPath = path.resolve(rootDirectory, resolvedPath);
      if (!fullPath.startsWith(path.resolve(rootDirectory))) {
        throw new Error('Access denied: Path is outside the sandbox');
      }
      if (!fs.existsSync(fullPath)) {
        throw new Error(`Directory not found: ${resolvedPath}`);
      }
      const files = fs.readdirSync(fullPath);
      return { files };
    },
  });
};

/**
 * Creates a tool for workers to read/update the central project document (project.md)
 * @param projectMdPath Path to the project.md file
 */
export const createProjectDocTool = (projectMdPath: string) => {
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
      if (!fs.existsSync(projectMdPath)) {
        throw new Error(`Project document not found at ${projectMdPath}`);
      }

      let fileContent = fs.readFileSync(projectMdPath, 'utf8');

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

      fs.writeFileSync(projectMdPath, fileContent);
      return { success: true };
    },
  });
};
