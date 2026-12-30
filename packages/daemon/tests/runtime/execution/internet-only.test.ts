import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BwrapRunner } from '../../../src/runtime/execution/bwrap-runner';
import { ContainerRunner } from '../../../src/runtime/execution/container-runner';
import {
  hostTool,
  internetOnlyRules,
  openInternetOnly,
  problemOf,
  socketFilter,
} from '../../../src/runtime/execution/internet-only';
import { withYes } from '../../../src/runtime/execution/own-network';
import type { ExecutionRunner } from '../../../src/runtime/execution/types';
import {
  TEST_IMAGE,
  WARM_UP_TIMEOUT_MS,
  bwrapWorks,
  dockerWithImage,
  engineCalls,
  execConfig,
  fakeEngine,
  tempDir,
  warmUpDocker,
} from './helpers';

const address = (at: string, cidr: string, internal = false) =>
  ({ address: at, cidr, internal, family: 'IPv4' }) as os.NetworkInterfaceInfo;

describe('the rules of the internet only', () => {
  it('refuse what is not the internet, and the networks of this computer', () => {
    const rules = internetOnlyRules({
      eth0: [address('81.2.69.142', '81.2.69.142/20')],
      vpn: [address('5.6.7.8', '5.6.7.8/1')],
      lo: [address('127.0.0.1', '127.0.0.1/8', true)],
    });
    for (const range of [
      '10.0.0.0/8',
      '100.64.0.0/10',
      '169.254.0.0/16',
      '172.16.0.0/12',
      '192.168.0.0/16',
      '81.2.64.0/20',
      '5.6.7.8/32',
    ]) {
      expect(rules).toContain(range);
    }
    expect(rules).toContain('meta nfproto ipv6 reject');
  });

  it('say what is missing', () => {
    expect(() => hostTool('nft', ['/nowhere'])).toThrow(
      /Nothing ran.*nftables.*own_network/
    );
    expect(() => socketFilter('mips')).toThrow('Nothing ran');
  });
});

describe('an engine that can not keep it', () => {
  it.each([
    ['podman', false],
    ['docker', true],
  ] as const)('runs nothing with %s (rootless: %s)', async (kind, rootless) => {
    const dir = tempDir('net-refused');
    try {
      const runner = new ContainerRunner(kind, execConfig(), {
        binary: fakeEngine(dir),
        rootless,
      });
      const result = await runner.run({
        cmd: 'true',
        workspace: dir,
        timeoutMs: 1000,
        network: 'egress',
      });
      expect(result.exitCode).toBeNull();
      expect(result.stderr).toContain('Nothing ran');
      expect(engineCalls(dir).filter(c => c.startsWith('run'))).toEqual([]);
      expect(await runner.internetOnlyProblem()).toContain('Nothing ran');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('a position that asks for the own network', () => {
  it('waits for a yes, and runs what stays inside meanwhile', async () => {
    const run = vi.fn().mockResolvedValue({ exitCode: 0 });
    let yes = false;
    const runner = withYes({ kind: 'docker', run }, 'tester', () => yes);
    const request = { cmd: 'true', workspace: '/w', timeoutMs: 1 };

    const refused = await runner.run({ ...request, network: 'own_network' });
    expect(refused.stderr).toContain('position allow-network tester');
    expect(run).not.toHaveBeenCalled();
    await runner.run({ ...request, network: 'none' });
    yes = true;
    await runner.run({ ...request, network: 'own_network' });
    expect(run).toHaveBeenCalledTimes(2);
  });
});

/** Tries each `address port` and prints what came of it. */
const NODE_PROBE = `
const net = require('net');
const go = async () => {
  for (const at of process.argv.slice(1)) {
    const [host, port] = at.split('|');
    const said = await new Promise(done => {
      const s = net.connect({ host, port: Number(port) });
      s.setTimeout(8000, () => { s.destroy(); done('timeout'); });
      s.on('connect', () => { s.destroy(); done('REACHED'); });
      s.on('error', e => done(e.code));
    });
    console.log(at + ' ' + said);
  }
};
go();`;
const PYTHON_PROBE = `
import socket, sys
def reach(at, bind=False):
    host, port = at.split('|')
    s = socket.socket(socket.AF_INET6 if ':' in host else socket.AF_INET)
    s.settimeout(8)
    try:
        if bind: s.setsockopt(socket.SOL_SOCKET, 25, b'tap0')
        s.connect((host, int(port)))
        return 'REACHED'
    except OSError as e:
        return type(e).__name__
for at in sys.argv[1:]:
    print(at, reach(at))
    print('bound', at, reach(at, True))
try:
    socket.socket(40, socket.SOCK_STREAM)
    print('vsock REACHED')
except OSError as e:
    print('vsock', e.errno)`;

const lan = Object.values(os.networkInterfaces())
  .flatMap(found => found ?? [])
  .find(i => i.family === 'IPv4' && !i.internal)?.address;

/** Our own server, on every address of this computer; nobody else is tried. */
function serve(): Promise<{ port: number; close: () => void }> {
  const server = net.createServer(socket => socket.destroy());
  return new Promise(resolve =>
    server.listen(0, '0.0.0.0', () =>
      resolve({
        port: (server.address() as AddressInfo).port,
        close: () => server.close(),
      })
    )
  );
}

const INTERNET = '9.9.9.9|53';

function holdsFor(
  make: () => ExecutionRunner,
  probe: { cmd: string; args: string[] },
  home: string[]
) {
  const workspace = tempDir('net-real');
  let server: Awaited<ReturnType<typeof serve>>;
  beforeAll(async () => {
    server = await serve();
  });
  afterAll(() => {
    server.close();
    fs.rmSync(workspace, { recursive: true, force: true });
  });
  const reached = async (
    network: 'egress' | 'own_network',
    targets: string[]
  ) => {
    const result = await make().run({
      cmd: probe.cmd,
      args: [...probe.args, ...targets],
      workspace,
      timeoutMs: 100_000,
      network,
    });
    expect(result.stderr).toBe('');
    expect(result.exitCode).toBe(0);
    return result.stdout
      .split('\n')
      .filter(line => line.endsWith('REACHED'))
      .map(line => line.replace(' REACHED', ''));
  };

  it('reaches the internet, and nothing of this computer', async () => {
    const own = [lan!, ...home].map(host => `${host}|${server.port}`);
    // The server is there to be reached
    expect(await reached('own_network', own.slice(0, 1))).toContain(own[0]);
    const found = await reached('egress', [...own, INTERNET]);
    expect(found).toContain(INTERNET);
    expect(found.filter(at => !at.endsWith(INTERNET))).toEqual([]);
  }, 200_000);
}

const bwrap =
  bwrapWorks() &&
  lan !== undefined &&
  fs.existsSync('/usr/bin/python3') &&
  (await problemOf(async () => (await openInternetOnly()).close())) ===
    undefined;

describe.skipIf(!bwrap)('the internet only, with bubblewrap', () => {
  const make = () => new BwrapRunner(execConfig());
  holdsFor(make, { cmd: 'python3', args: ['-c', PYTHON_PROBE] }, [
    '127.0.0.1',
    '10.0.2.2',
    '::1',
    `::ffff:${lan}`,
  ]);

  it('gives the program no say over the rules, and files stay yours', async () => {
    const workspace = tempDir('net-rights');
    try {
      const result = await make().run({
        cmd: 'sh',
        args: [
          '-c',
          `touch made; id -u; ${hostTool('nft')} flush ruleset 2>/dev/null && echo flushed; unshare -Ur true 2>/dev/null && echo nested; exit 3`,
        ],
        workspace,
        timeoutMs: 60_000,
        network: 'egress',
      });
      expect(result.stdout.trim()).toBe(String(process.getuid?.()));
      expect(result.exitCode).toBe(3);
      expect(fs.statSync(`${workspace}/made`).uid).toBe(process.getuid?.());
    } finally {
      fs.rmSync(workspace, { recursive: true, force: true });
    }
  });

  it('ends a run at its time limit', async () => {
    const workspace = tempDir('net-late');
    try {
      const result = await make().run({
        cmd: 'sleep',
        args: ['30'],
        workspace,
        timeoutMs: 1000,
        network: 'egress',
      });
      expect(result.timedOut).toBe(true);
      expect(result.stderr).not.toContain('Not ended');
    } finally {
      fs.rmSync(workspace, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!dockerWithImage() || lan === undefined)(
  'the internet only, with Docker',
  () => {
    beforeAll(warmUpDocker, WARM_UP_TIMEOUT_MS);
    const make = () =>
      new ContainerRunner('docker', execConfig({ image: TEST_IMAGE }), {
        officeId: `test-net-${process.pid}`,
      });
    holdsFor(make, { cmd: 'node', args: ['-e', NODE_PROBE] }, [
      '127.0.0.1',
      '172.17.0.1',
      '192.168.65.254',
      '::1',
      `::ffff:${lan}`,
    ]);

    it('can be kept here', async () => {
      expect(await make().internetOnlyProblem()).toBeUndefined();
    }, 60_000);
  }
);
