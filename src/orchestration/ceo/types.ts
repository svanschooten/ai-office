import { z } from 'zod';

/**
 * Structured output for task analysis
 */
export const TaskAnalysisSchema = z.object({
  subtasks: z
    .array(
      z.object({
        id: z.string().describe('Unique identifier for the subtask'),
        title: z.string().describe('Short title of the subtask'),
        description: z
          .string()
          .describe('Detailed description of what needs to be done'),
        required_skills: z
          .array(z.string())
          .describe(
            'Skills needed for this subtask (e.g., typescript, design, research)'
          ),
      })
    )
    .describe('Breakdown of the main task into smaller, manageable subtasks'),
  team_composition: z
    .array(
      z.object({
        position_id: z
          .string()
          .describe(
            'The ID of the position template to use (e.g., coder, designer, researcher)'
          ),
        count: z
          .number()
          .int()
          .min(1)
          .describe('Number of workers needed for this position'),
        reason: z.string().describe('Why this position is needed for the task'),
      })
    )
    .describe('Proposed team members based on required skills'),
  complexity_estimate: z
    .enum(['low', 'medium', 'high'])
    .describe('Estimated overall complexity of the task'),
  ambiguities: z
    .array(z.string())
    .optional()
    .describe(
      'Any parts of the request that are unclear or need more information'
    ),
});

export type TaskAnalysis = z.infer<typeof TaskAnalysisSchema>;
