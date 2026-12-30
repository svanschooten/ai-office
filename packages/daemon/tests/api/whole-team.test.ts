import { describe, expect, it } from 'vitest';
import { wholeTeam } from '../../src/api/routes/workers';
import type { WorkerRecord } from '../../src/store/repositories/workers';

const hired = (
  id: string,
  name: string,
  position: string,
  status: WorkerRecord['status']
) =>
  ({
    id,
    status,
    waitReason: null,
    config: { id, name, position, current_project: 'p1' },
  }) as unknown as WorkerRecord;

const said = (...records: WorkerRecord[]) =>
  wholeTeam(records).map(w => [w.id, w.status, w.earlierIds]);

describe('the whole team of a project', () => {
  it('keeps those who left, after those who are there', () => {
    expect(
      said(
        hired('w1', 'Ada', 'coder', 'terminated'),
        hired('w2', 'Bo', 'tester', 'idle')
      )
    ).toEqual([
      ['w2', 'idle', []],
      ['w1', 'terminated', []],
    ]);
  });

  it('has somebody who left and came back once', () => {
    const before = hired('w1', 'Ada', 'coder', 'terminated');
    const back = hired('w2', 'Ada', 'coder', 'working');
    expect(said(before, back)).toEqual([['w2', 'working', ['w1']]]);
    // And after it left again
    expect(said(before, hired('w2', 'Ada', 'coder', 'terminated'))).toEqual([
      ['w2', 'terminated', ['w1']],
    ]);
  });

  it('takes the same name in another position for another person', () => {
    expect(
      said(
        hired('w1', 'Ada', 'coder', 'terminated'),
        hired('w2', 'Ada', 'tester', 'idle')
      )
    ).toHaveLength(2);
  });
});
