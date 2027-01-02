/**
 * Asking a model for a draft that the user decides on: lessons (ADR-025) and
 * facts to remember (ADR-034). It gets the prompt and nothing else.
 */
import { Agent } from '@mastra/core/agent';
import type { ProjectId } from '@svanschooten/ai-office-core/types';
import type { ModelResolver } from '../../runtime/backends/backend-service';
import { answerByTool, answersByTool, type AnswerTool } from '../answer-tool';
import {
  NO_PROVIDER_RETRIES,
  type BeforeStep,
  type CallMeter,
  type ModelCallOptions,
} from '../base-agent';

export interface DraftingDeps {
  models: ModelResolver;
  callModel: <T>(
    call: (feedback: string | undefined, meter: CallMeter) => Promise<T>,
    options: ModelCallOptions<T>
  ) => Promise<T>;
  /** Whether a model may get the text of a project. */
  mayUse: (
    projectId: ProjectId,
    model: { backend: string; model: string }
  ) => boolean;
  /** Whether a model runs on your own computers (ADR-036). */
  isLocal: (model: { backend: string; model: string }) => boolean;
  /** False in an office from before 0.9.0. */
  followsCeo: () => boolean;
  beforeStep: BeforeStep;
  maxTokensPerCall: (backend: string) => number | undefined;
}

export interface DraftRequest<T> {
  /** What drafts, such as `lesson-drafter`. */
  id: string;
  name: string;
  instructions: string;
  prompt: string;
  tool: AnswerTool<T>;
  backend: string;
  model: string;
  /** The project it is counted for. It is completed: its budget is over. */
  projectId: ProjectId;
  /** What the model is told when it handed in nothing. */
  nothing: string;
}

/** The draft, as the model handed it in; undefined when it gave none. */
export async function askForDraft<T>(
  deps: DraftingDeps,
  { id, name, instructions, prompt, tool, ...request }: DraftRequest<T>
): Promise<T | undefined> {
  const { backend, model, projectId, nothing } = request;
  const { modelConfig, type } = deps.models(backend, model);
  const agent = new Agent({
    ...NO_PROVIDER_RETRIES,
    id,
    name,
    instructions,
    model: modelConfig,
  });
  const maxOutputTokens = deps.maxTokensPerCall(backend);
  let drafted: T | undefined;
  await deps.callModel(
    async (feedback, meter) => {
      const asked =
        feedback === undefined
          ? prompt
          : `${prompt}\n\nYour previous answer was not usable: ${feedback}`;
      drafted = undefined;
      if (answersByTool(type)) {
        const answer = await answerByTool(agent, asked, tool, {
          backendType: type,
          meter,
          beforeStep: deps.beforeStep,
          maxOutputTokens,
        });
        if (answer !== undefined) {
          drafted = answer.given;
          return answer.result;
        }
      }
      const result = await agent.generate(asked, {
        structuredOutput: { schema: tool.schema },
        abortSignal: meter.signal,
        onStepFinish: meter.onStepFinish,
        prepareStep: deps.beforeStep,
        ...(maxOutputTokens === undefined
          ? {}
          : { modelSettings: { maxOutputTokens } }),
      });
      drafted = result.object as T | undefined;
      return result;
    },
    {
      model: { backend, id: model },
      projectId,
      // The project is completed: there is nothing left to pause
      enforceBudget: false,
      validate: () => (drafted === undefined ? nothing : undefined),
    }
  );
  return drafted;
}
