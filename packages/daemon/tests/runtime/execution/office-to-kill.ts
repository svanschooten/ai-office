import { BwrapRunner } from '../../../src/runtime/execution/bwrap-runner';
import { ExecutionConfigSchema } from '@svanschooten/ai-office-core/config/schemas';

/** Runs one command in a sandbox, as an office that a test then kills. */
const [, , officeId, workspace, script] = process.argv;
process.stdout.write('up\n');
void new BwrapRunner(ExecutionConfigSchema.parse({}), { officeId }).run({
  cmd: 'sh',
  args: ['-c', script!],
  workspace: workspace!,
  timeoutMs: 60_000,
});
