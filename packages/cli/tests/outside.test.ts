import { describe, expect, it } from 'vitest';
import { Command } from 'commander';
import {
  describeOutside,
  grantOf,
  outsideOf,
  withOutside,
} from '../src/commands/outside';

const typed = (...args: string[]) =>
  outsideOf(withOutside(new Command()).parse(args, { from: 'user' }).opts());

describe('what something starts with from outside', () => {
  it('is nothing when you say nothing', () => {
    expect(typed()).toEqual({ connections: undefined, web: undefined });
  });

  it('is each connection you name, for all workers or some', () => {
    expect(
      typed(
        '--connection',
        'github',
        '--connection',
        'notes=researcher, writer',
        '--no-web'
      )
    ).toEqual({
      connections: [
        { connection: 'github' },
        { connection: 'notes', positions: ['researcher', 'writer'] },
      ],
      web: false,
    });
    expect(typed('--no-connection', '--web')).toEqual({
      connections: [],
      web: true,
    });
  });

  it('says what is wrong with a name', () => {
    for (const wrong of ['', '=writer', 'github=', 'github= , ']) {
      expect(() => grantOf(wrong)).toThrow('is no connection');
    }
  });

  it('is shown where it is not the usual', () => {
    expect(describeOutside({ web: undefined })).toEqual([]);
    expect(
      describeOutside({
        connections: [
          { connection: 'github' },
          { connection: 'notes', positions: ['writer'] },
        ],
        web: false,
      })
    ).toEqual([
      'Connections: github (all workers); notes (writer)',
      'Its workers have no web',
    ]);
  });
});
