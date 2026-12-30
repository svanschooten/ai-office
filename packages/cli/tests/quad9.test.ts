import { expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runCli } from '../../../tests/helpers/cli';
import { stubApi } from '../../../tests/helpers/stub-api';

it('says who looks up names, and asks before it turns Quad9 off', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-quad9-'));
  let quad9 = true;
  const api = await stubApi((route, query) => {
    if (route === 'PATCH /settings') {
      if (query.get('confirm') !== 'execution.quad9') {
        const details = [{ path: 'execution.quad9', message: 'It can ask.' }];
        const error = { code: 'confirmation_required', message: 'm', details };
        return { status: 409, body: { error } };
      }
      quad9 = false;
    }
    const restart = {
      needed: !quad9,
      keys: quad9 ? [] : ['execution'],
    };
    return { body: { settings: { execution: { quad9 } }, restart } };
  });
  const run = (args: string[], yes = false) =>
    runCli(['office', 'quad9', ...args], {
      home,
      env: api.env,
      ask: () => Promise.resolve(yes),
    });
  try {
    expect((await run([])).out).toContain('On: Quad9');
    expect((await run(['off'])).out).toContain('Nothing was changed');
    const off = await run(['off'], true);
    expect(off.out).toContain('your router or provider sees them');
    expect(off.out).toContain('wait for a restart');
    expect((await run(['maybe'])).err).toContain('Choose on or off');
  } finally {
    await api.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});
