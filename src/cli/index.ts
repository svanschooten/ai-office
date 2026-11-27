#!/usr/bin/env node
import { buildCli } from './program';

async function main() {
  const { program, runner } = buildCli();
  await program.parseAsync(process.argv);
  process.exitCode = runner.exitCode;
}

void main();
