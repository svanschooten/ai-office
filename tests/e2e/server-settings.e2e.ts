/** New server settings from a client: on trial, then kept or undone. */
import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'yaml';
import { freePort, TestOffice } from './harness';

describe('new server settings', () => {
  let office: TestOffice;
  let first: number;
  let second: number;
  beforeAll(async () => {
    [first, second] = [await freePort(), await freePort()];
    office = await TestOffice.create({
      config: { server: { port: first } },
      // It would override the port
      env: { AI_OFFICE_PORT: '' },
    });
  });
  afterAll(() => office?.destroy());

  const server = () =>
    yaml.parse(
      fs.readFileSync(path.join(office.home, 'config/config.yaml'), 'utf8')
    ).server;
  const url = () =>
    JSON.parse(fs.readFileSync(path.join(office.home, 'endpoint.json'), 'utf8'))
      .url;
  const change = async () => {
    await office
      .api()
      .patchSettings({ server: { port: second, tls: 'self-signed' } });
    return office.cli<{ trialUntil?: string }>('office', 'restart', '--now');
  };

  it('come into use after a restart, and go back when undone', async () => {
    expect((await change()).trialUntil).toBeDefined();
    expect(url()).toBe(`https://127.0.0.1:${second}`);
    // One trial at a time: which settings are the ones before is clear
    await expect(
      office.api().patchSettings({ server: { port: first } })
    ).rejects.toThrow('on trial');

    await office.cli('office', 'keep', '--undo');
    await vi.waitFor(() => expect(url()).toBe(`http://127.0.0.1:${first}`), {
      timeout: 15_000,
      interval: 100,
    });
    await office.cli('office', 'status');
    expect(server()).toEqual({ port: first });
  });

  it('are still on trial after a stop, and stay once kept', async () => {
    await change();
    await office.stop();
    const started = (await office.start()) as { serverTrial?: boolean };
    expect(started.serverTrial).toBe(true);
    expect((await office.api().getSettings()).serverTrial).toBeDefined();

    await office.cli('office', 'keep');
    expect((await office.api().getSettings()).serverTrial).toBeUndefined();
    expect((await office.runCli(['office', 'keep'])).code).toBe(5);
    const again = await office.cli<{ trialUntil?: string }>(
      'office',
      'restart',
      '--now'
    );
    expect(again.trialUntil).toBeUndefined();
    expect(server()).toEqual({ port: second, tls: 'self-signed' });
    expect(await office.cli('events', 'verify')).toMatchObject({ ok: true });
  });
});
