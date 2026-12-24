import { describe, it, expect } from 'vitest';
import {
  TurnLedger,
  MAX_WRITES_PER_FILE,
} from '../../../src/agents/worker/turn-ledger';

/** A ledger that already wrote `file` as often as it may. */
const full = (file: string) => {
  const ledger = new TurnLedger('t1');
  for (let i = 0; i < MAX_WRITES_PER_FILE; i++) ledger.wrote(file);
  return ledger;
};

const refusal = (ledger: TurnLedger, file: string) => {
  try {
    ledger.checkWrite(file);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error(`${file} was not refused`);
};

describe('a turn ledger', () => {
  it('says after a first refusal that other files can still be written', () => {
    const ledger = full('a.md');
    expect(refusal(ledger, 'a.md')).toContain(
      'You can still write other files.'
    );
    expect(() => ledger.checkWrite('b.md')).not.toThrow();
  });

  it('says after a second refusal that write_file is off for the turn', () => {
    const ledger = full('a.md');
    refusal(ledger, 'a.md');
    const second = refusal(ledger, 'a.md');
    expect(second).toContain('write_file is off for the rest of this turn.');
    expect(second).not.toContain('You can still write other files.');
  });

  it('refuses an append only once write_file is off', () => {
    const ledger = full('a.md');
    refusal(ledger, 'a.md');
    expect(() => ledger.checkWrite('a.md', false)).not.toThrow();
    refusal(ledger, 'a.md');
    expect(() => ledger.checkWrite('a.md', false)).toThrow('write_file is off');
  });

  it('pauses write_file for one step after one refusal', () => {
    const ledger = full('a.md');
    expect(ledger.takeWritePause()).toBe(false);
    refusal(ledger, 'a.md');
    expect(ledger.takeWritePause()).toBe(true);
    expect(ledger.takeWritePause()).toBe(false);
  });

  it('stops write_file for the turn after two refusals in one step', () => {
    // Two parallel calls of one step, both refused
    const ledger = full('a.md');
    refusal(ledger, 'a.md');
    refusal(ledger, 'a.md');
    expect(ledger.takeWritePause()).toBe(true);
    expect(ledger.takeWritePause()).toBe(true);
    expect(ledger.takeWritePause()).toBe(true);
  });
});
