import { ApiRequestError } from '@svanschooten/ai-office-contract';
import type { CommandContext } from './context';
import { printable } from './format';

/**
 * Send what gives a project a folder; when that holds files the office will
 * follow, only once the user has seen which and agrees. Undefined when not.
 */
export async function withOfficeFiles<T>(
  context: CommandContext,
  folder: string,
  send: (accepted: { acceptOfficeFiles?: true }) => Promise<T>
): Promise<T | undefined> {
  try {
    return await send({});
  } catch (error) {
    if (
      !(error instanceof ApiRequestError) ||
      error.code !== 'confirmation_required'
    ) {
      throw error;
    }
    const files = error.details.map(
      ({ path: file, message }) => `${printable(file)} (${printable(message)})`
    );
    context.info(
      `The folder already holds files the office will follow, which agents may have written. A position template can give workers tools and the network.`
    );
    const agreed = await context.confirm(
      `use the office files in ${printable(folder)}: ${files.join(', ')}`
    );
    return agreed ? send({ acceptOfficeFiles: true }) : undefined;
  }
}
