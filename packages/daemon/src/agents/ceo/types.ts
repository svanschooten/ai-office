import { z } from 'zod';
import type { PositionRole } from '@svanschooten/ai-office-core/roles';

/**
 * Structured output for project analysis
 */
export const ProjectAnalysisSchema = z.object({
  formal_name: z
    .string()
    .describe(
      'A formal, concise name for the project based on the description'
    ),
  details: z
    .string()
    .describe(
      'A detailed technical breakdown of the project requirements and scope. Repeat exactly what the user fixed, such as names, files, formats, and what a function takes and returns: the team works from this too'
    ),
  subprojects: z
    .array(
      z.object({
        id: z.string().describe('Unique identifier for the subproject'),
        title: z.string().describe('Short title of the subproject'),
        description: z
          .string()
          .describe('Detailed description of what needs to be done'),
        required_skills: z
          .array(z.string())
          .describe(
            'Skills needed for this subproject (e.g., typescript, design, research)'
          ),
      })
    )
    .describe(
      'Breakdown of the main project into smaller, manageable subprojects'
    ),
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
        reason: z
          .string()
          .describe('Why this position is needed for the project'),
      })
    )
    .describe('Proposed team members based on required skills'),
  // 0 is taken as 1 (see team.ts): refusing it cost a model call, and a
  // model that kept answering 0 failed the whole analysis
  project_managers: z
    .number()
    .int()
    .min(0)
    .max(5)
    .optional()
    .describe(
      'How many project managers the team needs: 1 for most projects, more only for large ones with independent workstreams. Do not list them in team_composition.'
    ),
  workstreams: z
    .array(z.string())
    .optional()
    .describe(
      'With more than one project manager: a short name for the workstream of each manager after the first'
    ),
  one_worker: z
    .boolean()
    .optional()
    .describe(
      'true only when one worker can do all of it in one go, without a plan or a second look: one summary, one short text, one small script. Leave it out when in doubt, or when the user wants a team'
    ),
  complexity_estimate: z
    .enum(['low', 'medium', 'high'])
    .describe('Estimated overall complexity of the project'),
  questions: z
    .array(z.string())
    .optional()
    .describe(
      'Specific questions for the user to clarify requirements before proceeding'
    ),
  ambiguities: z
    .array(z.string())
    .optional()
    .describe(
      'Any parts of the request that are unclear or need more information'
    ),
});

type GeneratedAnalysis = z.infer<typeof ProjectAnalysisSchema>;

/** A slot in the team; the office marks the project managers' slot. */
export type TeamCompositionMember =
  GeneratedAnalysis['team_composition'][number] & {
    role?: PositionRole | undefined;
  };

/** The CEO's analysis, with the team as the office proposes it. */
export type ProjectAnalysis = Omit<GeneratedAnalysis, 'team_composition'> & {
  team_composition: TeamCompositionMember[];
};
