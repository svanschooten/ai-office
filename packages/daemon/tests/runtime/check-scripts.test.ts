import { describe, expect, it } from 'vitest';
import { scriptsOf } from '../../src/runtime/check-scripts';

describe('the scripts a command runs', () => {
  it.each<[string, string[]]>([
    ['node check.js index.html', ['check.js']],
    ['node ./check.js docs && node own.js', ['./check.js', 'own.js']],
    ['CI=1 node --no-warnings "my check.js"', ['my check.js']],
    ['node -r ./setup.js check.js', ['./setup.js', 'check.js']],
    ['npx -y tsx scripts/check.ts src/a.ts', ['scripts/check.ts']],
    ['./check.sh README.md | tee out.txt', ['./check.sh']],
    ['sh -e check.sh', ['check.sh']],
    ['bash -euo pipefail check.sh', ['check.sh']],
    ['. ./env.sh; python3 -W ignore check.py', ['./env.sh', 'check.py']],
    ['deno run --allow-read check.ts', ['check.ts']],
    // The team's work, code in the command, or not a file of the project
    ['npm test', []],
    ['test -f README.md', []],
    ['node --test tests/a.test.js', []],
    ['node -e "1" check.js', []],
    ['python -m pytest tests/a.py', []],
    ['node_modules/.bin/eslint src/a.js', []],
  ])('%s', (command, scripts) => {
    expect(scriptsOf(command)).toEqual(scripts);
  });
});
