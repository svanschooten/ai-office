import { createTool } from '@mastra/core/tools';
import { looseSchemas } from '../base-agent';
import { ProjectAnalysisSchema } from './types';
import type { z } from 'zod';

type Analysis = z.infer<typeof ProjectAnalysisSchema>;

/** Steps a model gets: its call, and two to correct one that was refused. */
const MAX_STEPS = 3;

/** Ends the prompt of a model that hands in its analysis with the tool. */
export const SUBMIT_ANALYSIS_PROMPT =
  'Hand in your analysis by calling the submit_analysis tool once. Do not answer in text.';

/**
 * Takes the analysis as a call of a `submit_analysis` tool.
 *
 * For local models. Asked for JSON in a request without tools, qwen3.5-4b
 * reasons until its answer is cut off; with a tool to call, it reasons
 * briefly. It must be a tool that ends the work: one that looks something up
 * is called step after step instead.
 */
export function submitAnalysis(backendType: string) {
  let submitted: Analysis | undefined;
  const tool = createTool({
    id: 'submit_analysis',
    description: 'Hand in the analysis of the project and the proposed team',
    inputSchema: ProjectAnalysisSchema,
    execute: async (analysis: Analysis) => {
      submitted = analysis;
      return { success: true };
    },
  });
  return {
    options: {
      toolsets: {
        ceo: looseSchemas({ submit_analysis: tool }, backendType),
      },
      maxSteps: MAX_STEPS,
      stopWhen: () => submitted !== undefined,
    },
    /** What was handed in, or else the JSON in the answer's text. */
    analysis: (text: string | undefined): Analysis | undefined =>
      submitted ?? analysisIn(text ?? ''),
  };
}

/** The analysis a model wrote as text, although it was asked to call a tool. */
function analysisIn(text: string): Analysis | undefined {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end < start) return undefined;
  try {
    return ProjectAnalysisSchema.safeParse(
      JSON.parse(text.slice(start, end + 1))
    ).data;
  } catch {
    return undefined;
  }
}
