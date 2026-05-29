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
    path: z.string().describe('Relative path to the file from the task root'),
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
    path: z.string().describe('Relative path to the file from the task root'),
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
      .describe('Relative path to the directory from the task root'),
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
 * Creates a tool for workers to read/update the central task document (task.md)
 * @param taskMdPath Path to the task.md file
 */
export const createTaskDocTool = (taskMdPath: string) => {
  const inputSchema = z.object({
    action: z.enum(['read', 'update_plan', 'update_todo']),
    content: z
      .string()
      .optional()
      .describe('New content for the specified section'),
  });

  return createTool({
    id: 'manage_task_doc',
    description: 'Read or update the central task document (task.md)',
    inputSchema,
    outputSchema: z.object({
      content: z.string().optional(),
      success: z.boolean().optional(),
    }),
    execute: async ({ action, content }: z.infer<typeof inputSchema>) => {
      if (!fs.existsSync(taskMdPath)) {
        throw new Error(`Task document not found at ${taskMdPath}`);
      }

      let fileContent = fs.readFileSync(taskMdPath, 'utf8');

      if (action === 'read') {
        return { content: fileContent };
      }

      if (action === 'update_plan' && content) {
        fileContent = fileContent.replace(
          /## Plan\n([\s\S]*?)\n## TODO/,
          `## Plan\n${content}\n\n## TODO`
        );
      } else if (action === 'update_todo' && content) {
        fileContent = fileContent.replace(
          /## TODO\n([\s\S]*)$/,
          `## TODO\n${content}`
        );
      }

      fs.writeFileSync(taskMdPath, fileContent);
      return { success: true };
    },
  });
};
