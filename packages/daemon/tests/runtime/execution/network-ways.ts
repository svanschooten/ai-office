import { expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Ways around a sandbox's network that no shell or Node.js can take: the
 * calls themselves, each as a tiny program for 64-bit x86 that needs nothing
 * else. It ends with the error of the call, or with 0 when that worked.
 */
const AF_VSOCK = 40;
const SOCK_STREAM = 1;
const BASE = 0x400000;
const HEAD = 64 + 56;

const u32 = (value: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value >>> 0);
  return [...bytes];
};

/** mov eax, call; then the arguments, the call, and exit(-result or 0). */
function program(call: number, args: number[], bits: 32 | 64): Buffer {
  // edi, esi, edx for `syscall`; ebx, ecx, edx for `int 0x80`
  const registers = bits === 64 ? [0xbf, 0xbe, 0xba] : [0xbb, 0xb9, 0xba];
  const code = [
    ...[0xb8, ...u32(call)],
    ...registers.flatMap((mov, i) => [mov, ...u32(args[i] ?? 0)]),
    ...(bits === 64 ? [0x0f, 0x05] : [0xcd, 0x80]),
    ...[0x31, 0xff], // xor edi, edi
    ...[0x85, 0xc0], // test eax, eax
    ...[0x79, 0x04], // jns +4
    ...[0xf7, 0xd8], // neg eax
    ...[0x89, 0xc7], // mov edi, eax
    ...[0xb8, ...u32(60), 0x0f, 0x05], // exit
  ];
  const file = Buffer.alloc(0x400);
  file.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]);
  file.writeUInt16LE(2, 16); // a program
  file.writeUInt16LE(62, 18); // x86-64
  file.writeUInt32LE(1, 20);
  file.writeBigUInt64LE(BigInt(BASE + HEAD), 24); // where it starts
  file.writeBigUInt64LE(64n, 32);
  file.writeUInt16LE(64, 52);
  file.writeUInt16LE(56, 54);
  file.writeUInt16LE(1, 56);
  file.writeUInt32LE(1, 64); // load it all, to read, write and run
  file.writeUInt32LE(7, 68);
  file.writeBigUInt64LE(BigInt(BASE), 80);
  file.writeBigUInt64LE(BigInt(BASE), 88);
  file.writeBigUInt64LE(BigInt(file.length), 96);
  file.writeBigUInt64LE(BigInt(file.length), 104);
  file.writeBigUInt64LE(0x1000n, 112);
  file.set(code, HEAD);
  // What `socketcall` reads its own arguments from
  file.set([AF_VSOCK, SOCK_STREAM, 0].flatMap(u32), DATA);
  return file;
}

/** Zeros after the first 12 bytes, for what io_uring wants to be told. */
const DATA = 0x200;
const ZEROS = BASE + DATA + 16;

const WAYS = {
  vsock: program(41, [AF_VSOCK, SOCK_STREAM], 64),
  'vsock-x32': program(0x40000000 + 41, [AF_VSOCK, SOCK_STREAM], 64),
  'vsock-32-bit': program(359, [AF_VSOCK, SOCK_STREAM], 32),
  'vsock-socketcall': program(102, [1, BASE + DATA], 32),
  'io-uring': program(425, [1, ZEROS], 64),
};

/** Puts them in a folder, and gives the script that tries each. */
export function plantNetworkWays(workspace: string): string {
  for (const [name, bytes] of Object.entries(WAYS)) {
    fs.writeFileSync(path.join(workspace, name), bytes, { mode: 0o755 });
  }
  return Object.keys(WAYS)
    .map(name => `./${name}; echo "${name} $?"`)
    .join('\n');
}

/** Errors that say no: EPERM, EACCES, ENOSYS. */
export const REFUSED = Object.keys(WAYS).map(name =>
  expect.stringMatching(new RegExp(`^${name} (1|13|38)$`))
);
