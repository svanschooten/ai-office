import * as fs from 'node:fs';
import { spawnSync } from 'node:child_process';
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
  ownContainer,
  ownNameServer,
  problemOf,
  socketFilter,
} from '../../../src/runtime/execution/internet-only';
import {
  OwnNetwork,
  withYes,
} from '../../../src/runtime/execution/own-network';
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
import { REFUSED, plantNetworkWays } from './network-ways';

const address = (at: string, cidr: string, internal = false) =>
  ({ address: at, cidr, internal, family: 'IPv4' }) as os.NetworkInterfaceInfo;

describe('the rules of the internet only', () => {
  it('refuse what is not the internet, and the networks of this computer', () => {
    const rules = internetOnlyRules(undefined, {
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
    expect(socketFilter('mips')).toBeUndefined();
  });
});

it('keeps a yes from when only versions were saved', async () => {
  const yes = new OwnNetwork();
  await yes.load({ get: async () => '["v1",["v2","tester"]]', set: vi.fn() });
  expect(['v1', 'v2', 'v3'].map(v => yes.has(v))).toEqual([true, true, false]);
});

describe('an office in a container', () => {
  it('finds which one it is in', () => {
    const dir = tempDir('own-container');
    try {
      const id = 'ab'.repeat(32);
      const file = `${dir}/mountinfo`;
      fs.writeFileSync(
        file,
        `1 2 8:1 /docker/containers/${id}/hostname /etc/hostname rw - ext4 /dev/sda rw\n`
      );
      expect(ownContainer(file, file)).toBe(id);
      expect(ownContainer(file, `${dir}/none`)).toBeUndefined();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("this computer's own name server", () => {
  const server = (text: string, sameComputer = false) => {
    const dir = tempDir('resolv');
    try {
      fs.writeFileSync(`${dir}/resolv.conf`, text);
      return ownNameServer(sameComputer, `${dir}/resolv.conf`, {
        lo: [
          address('127.0.0.1', '127.0.0.1/8', true),
          address('10.255.255.254', '10.255.255.254/32', true),
        ],
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };

  it('is the first one that a sandbox can ask', () => {
    expect(
      server('# nameserver 1.1.1.1\nnameserver ::1\nnameserver 192.168.1.1\n')
    ).toBe('192.168.1.1');
    // WSL's own answers bubblewrap, which starts from this computer
    expect(server('nameserver 10.255.255.254\n', true)).toBe('10.255.255.254');
  });

  it.each([
    ['nameserver 10.255.255.254\n', "not in Docker's network"],
    ['nameserver 127.0.0.1\n', 'only answers on this computer'],
    ['nameserver fe80::1\n', 'IPv6'],
    ['search home\n', 'names none'],
  ])('is refused, never replaced by Quad9: %j', (text, why) => {
    expect(() => server(text)).toThrow(why);
    expect(() => server(text)).toThrow(/Nothing ran.*office quad9 on/);
  });

  it('is only open for names', () => {
    const rules = internetOnlyRules('192.168.1.1', {});
    const [open, shut] = [
      'ip daddr 192.168.1.1 meta l4proto { tcp, udp } th dport 53 accept',
      'ip daddr 192.168.1.1 reject',
    ].map(rule => rules.indexOf(rule));
    expect(open).toBeGreaterThan(0);
    expect(shut).toBeGreaterThan(open!);
    expect(rules.indexOf('@own reject')).toBeGreaterThan(shut!);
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

/** Answers 192.168.77.7 to every question for an IPv4 address. */
const NAME_SERVER = `
const socket = require('dgram').createSocket('udp4');
socket.on('message', (asked, from) => {
  let end = 12;
  while (asked[end] !== 0) end += asked[end] + 1;
  end += 5;
  const isA = asked[end - 3] === 1;
  const head = Buffer.from(asked.subarray(0, 12));
  head.writeUInt16BE(0x8180, 2);
  head.writeUInt16BE(isA ? 1 : 0, 6);
  head.writeUInt16BE(0, 8);
  head.writeUInt16BE(0, 10);
  const answer = Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 9, 0, 4, 192, 168, 77, 7]);
  socket.send(
    Buffer.concat([head, asked.subarray(12, end), ...(isA ? [answer] : [])]),
    from.port, from.address
  );
});
const net = require('net');
const open = port => new Promise(done => net.createServer(s => s.destroy()).listen(port, done));
socket.bind(53, () => Promise.all([open(53), open(8053)]).then(() => console.log('ready')));`;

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

  it.skipIf(process.arch !== 'x64').each(['none', 'egress'] as const)(
    'has no way around its network (%s)',
    async network => {
      const result = await make().run({
        cmd: 'sh',
        args: ['-c', plantNetworkWays(workspace)],
        workspace,
        timeoutMs: 100_000,
        network,
      });
      expect(result.stdout.trim().split('\n')).toEqual(REFUSED);
    },
    200_000
  );
}

const bwrapProblem = !bwrapWorks()
  ? 'bubblewrap does not work'
  : lan === undefined || !fs.existsSync('/usr/bin/python3')
    ? 'there is no network or no Python'
    : await problemOf(async () => (await openInternetOnly()).close());
if (
  bwrapProblem !== undefined &&
  process.env.AI_OFFICE_REQUIRE_BWRAP === 'true'
) {
  throw new Error(`AI_OFFICE_REQUIRE_BWRAP is set, but ${bwrapProblem}`);
}
const bwrap = bwrapProblem === undefined;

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

  it('has no way to the host of a virtual machine without a network', async () => {
    const workspace = tempDir('no-net');
    try {
      const result = await make().run({
        cmd: 'python3',
        args: ['-c', PYTHON_PROBE],
        workspace,
        timeoutMs: 60_000,
        network: 'none',
      });
      expect(result.stdout.trim()).toBe('vsock 1');
    } finally {
      fs.rmSync(workspace, { recursive: true, force: true });
    }
  });

  // Where this computer is its own name server, as in WSL, so nobody else's
  // ports are tried
  const wsl = Object.values(os.networkInterfaces())
    .flatMap(found => found ?? [])
    .find(
      i => i.internal && !i.address.startsWith('127.') && i.family === 'IPv4'
    );
  const self =
    wsl !== undefined &&
    fs
      .readFileSync('/etc/resolv.conf', 'utf8')
      .includes(`nameserver ${wsl.address}\n`);
  it.skipIf(!self)(
    'asks only port 53 of its name server with Quad9 off',
    async () => {
      const workspace = tempDir('own-names');
      const server = await serve();
      try {
        const probe = async (quad9: boolean) => {
          const result = await new BwrapRunner(execConfig({ quad9 })).run({
            cmd: 'sh',
            args: [
              '-c',
              'cat /etc/resolv.conf; exec python3 -c "$@"',
              'sh',
              PYTHON_PROBE,
              `${wsl!.address}|53`,
              `${wsl!.address}|${server.port}`,
            ],
            workspace,
            timeoutMs: 60_000,
            network: 'egress',
          });
          return result.stdout;
        };
        const off = await probe(false);
        expect(off).toContain(`nameserver ${wsl!.address}\n`);
        expect(off).not.toContain('9.9.9.9');
        expect(off).toContain(`${wsl!.address}|53 REACHED`);
        expect(off).not.toContain(`|${server.port} REACHED`);
        const on = await probe(true);
        expect(on).toContain('nameserver 9.9.9.9');
        expect(on).not.toContain('REACHED');
      } finally {
        server.close();
        fs.rmSync(workspace, { recursive: true, force: true });
      }
    },
    120_000
  );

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

    it('asks only port 53 of its name server with Quad9 off', async () => {
      const name = `ai-office-test-names-${process.pid}`;
      const docker = (...args: string[]) =>
        spawnSync('docker', args, { encoding: 'utf8', timeout: 60_000 });
      const workspace = tempDir('own-names');
      try {
        docker(
          ...['run', '--detach', '--rm', '--name', name, '--pull', 'never'],
          ...['--entrypoint', 'node', TEST_IMAGE, '-e', NAME_SERVER]
        );
        await vi.waitFor(
          () => expect(docker('logs', name).stdout).toContain('ready'),
          { timeout: 30_000, interval: 300 }
        );
        const at = docker(
          ...['inspect', '--format'],
          ...['{{.NetworkSettings.Networks.bridge.IPAddress}}', name]
        ).stdout.trim();
        fs.writeFileSync(`${workspace}/resolv.conf`, `nameserver ${at}\n`);
        const probe = async (quad9: boolean) => {
          const result = await new ContainerRunner(
            'docker',
            execConfig({ image: TEST_IMAGE, quad9 }),
            {
              officeId: `test-net-${process.pid}`,
              resolvConf: `${workspace}/resolv.conf`,
            }
          ).run({
            cmd: 'node',
            args: [
              '-e',
              `require('dns').lookup('nas.house.test', (e, a) => { console.log('name', e?.code ?? a); ${NODE_PROBE} });`,
              ...[`${at}|53`, `${at}|8053`],
            ],
            workspace,
            timeoutMs: 60_000,
            network: 'egress',
          });
          return `${result.stdout}${result.stderr}`;
        };
        const off = await probe(false);
        // Only our own server knows this name
        expect(off).toContain('name 192.168.77.7');
        expect(off).toContain(`${at}|53 REACHED`);
        expect(off).not.toContain(`${at}|8053 REACHED`);
        const on = await probe(true);
        expect(on).toContain('name ENOTFOUND');
        expect(on).not.toContain('REACHED');
      } finally {
        docker('rm', '--force', name);
        fs.rmSync(workspace, { recursive: true, force: true });
      }
    }, 200_000);

    it('can be kept here', async () => {
      expect(await make().internetOnlyProblem()).toBeUndefined();
    }, 60_000);
  }
);
