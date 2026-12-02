#!/usr/bin/env node
import { buildCli } from './program';

// A reader that leaves, as `| head` does, ends the command quietly
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EPIPE') throw error;
  process.exit();
});

async function main() {
  const { program, runner } = buildCli();
  await program.parseAsync(process.argv);
  process.exitCode = runner.exitCode;
}

void main();
