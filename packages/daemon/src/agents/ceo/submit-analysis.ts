import type { AnswerTool } from '../answer-tool';
import { ProjectAnalysis, ProjectAnalysisSchema } from './types';

/** How a local model hands in its analysis. */
export const SUBMIT_ANALYSIS: AnswerTool<ProjectAnalysis> = {
  id: 'submit_analysis',
  description: 'Hand in the analysis of the project and the proposed team',
  schema: ProjectAnalysisSchema,
  prompt:
    'Hand in your analysis by calling the submit_analysis tool once. Do not answer in text.',
};

/**
 * The analysis a model wrote as text, although it was asked to call a tool,
 * or what is wrong with it.
 */
export function analysisIn(text: string): {
  analysis?: ProjectAnalysis | undefined;
  problem?: string | undefined;
} {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end < start) return {};
  let json: unknown;
  try {
    // A field it leaves out may be null, as in a call
    json = JSON.parse(text.slice(start, end + 1), (_key, value: unknown) =>
      value === null ? undefined : value
    );
  } catch {
    return {};
  }
  const parsed = ProjectAnalysisSchema.safeParse(json);
  if (parsed.success) return { analysis: parsed.data };
  const problems = parsed.error.issues.map(
    issue => `${issue.path.join('.') || 'analysis'}: ${issue.message}`
  );
  return { problem: `Your analysis was not valid: ${problems.join('; ')}` };
}
