/** What the CLI does with the process's own terminal and signals. */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { PassThrough, Readable } from 'stream';
import { CommandContext, processEnvironment } from '../src/context';

const confirm = vi.hoisted(() => vi.fn());
vi.mock('@inquirer/confirm', () => ({ default: confirm }));

afterEach(() => {
  vi.restoreAllMocks();
  confirm.mockReset();
});

function stdin(stream: Readable, isTTY: boolean) {
  vi.spyOn(process, 'stdin', 'get').mockReturnValue(
    Object.assign(stream, { isTTY }) as never
  );
}

describe('the terminal', () => {
  it('has nobody to ask when the input is piped', () => {
    stdin(new PassThrough(), false);
    expect(processEnvironment().io.ask).toBeUndefined();
  });

  it('asks on stderr, and takes Ctrl+C for a no', async () => {
    stdin(new PassThrough(), true);
    const { ask } = processEnvironment().io;
    confirm.mockResolvedValueOnce(true);
    expect(await ask!('Go?')).toBe(true);
    expect(confirm).toHaveBeenCalledWith(
      { message: 'Go?', default: false },
      expect.objectContaining({ output: process.stderr })
    );
    confirm.mockRejectedValueOnce(
      Object.assign(new Error('closed'), { name: 'ExitPromptError' })
    );
    expect(await ask!('Go?')).toBe(false);
    confirm.mockRejectedValueOnce(new Error('no terminal'));
    await expect(ask!('Go?')).rejects.toThrow('no terminal');
  });

  it('reads all that is piped in, characters cut in two included', async () => {
    const euro = Buffer.from('€');
    stdin(Readable.from([euro.subarray(0, 1), euro.subarray(1)]), false);
    expect(await processEnvironment().io.read!()).toBe('€');
  });

  it('gives the lines that came before anyone asked for them', async () => {
    const input = new PassThrough();
    stdin(input, false);
    const lines = processEnvironment().io.lines!();
    input.end('one\ntwo\n');
    await new Promise(resolve => setImmediate(resolve));
    // Shows nothing: there is no terminal to show it on
    lines.prompt();
    const read: string[] = [];
    for await (const line of lines) read.push(line);
    expect(read).toEqual(['one', 'two']);
    expect(lines.interrupted!()).toBe(false);
    lines.close();
  });

  it('ends the lines at Ctrl+C, and tells it from their end', async () => {
    const input = new PassThrough();
    stdin(input, true);
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const lines = processEnvironment().io.lines!();
    lines.prompt();
    input.write('\u0003');
    const read: string[] = [];
    for await (const line of lines) read.push(line);
    expect(read).toEqual([]);
    expect(lines.interrupted!()).toBe(true);
  });

  it('writes to the process, and knows whether that is a terminal', () => {
    const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const { io } = processEnvironment();
    io.out('result');
    io.err('notice');
    expect(out).toHaveBeenCalledWith('result');
    expect(err).toHaveBeenCalledWith('notice');
    expect(io.interactive).toBe(process.stdout.isTTY === true);
  });
});

it.each(['SIGINT', 'SIGTERM'])('ends a command in order at %s', name => {
  const handlers = new Map<string | symbol, () => void>();
  vi.spyOn(process, 'once').mockImplementation((event, handler) => {
    handlers.set(event, handler as () => void);
    return process;
  });
  const context = new CommandContext({}, processEnvironment());
  // Only a command that can be interrupted takes the signals
  expect(handlers.size).toBe(0);
  const { interrupted } = context;
  expect(interrupted.aborted).toBe(false);
  handlers.get(name)!();
  expect(interrupted.aborted).toBe(true);
  expect(context.interrupted).toBe(interrupted);
});
