import { describe, expect, it } from 'vitest';
import { checkpointOf } from '../src/checkpoints';
import { GlobalConfigSchema } from '../src/config/schemas';

describe('when a checkpoint comes', () => {
  it('reads the words of the list, and else keeps yours', () => {
    expect(checkpointOf(' Design ')).toEqual({ kind: 'design' });
    expect(checkpointOf('milestones')).toEqual({ kind: 'milestones' });
    expect(checkpointOf('cost=$2.50')).toEqual({ kind: 'cost', amount: 2.5 });
    expect(checkpointOf('The design of the logo')).toEqual({
      kind: 'own',
      text: 'The design of the logo',
    });
    for (const wrong of ['', '  ', 'cost=', 'cost=0', 'cost=much']) {
      expect(() => checkpointOf(wrong)).toThrow();
    }
  });

  it('is checked in the settings, so that every project can start', () => {
    const parse = (checkpoints: object) =>
      GlobalConfigSchema.safeParse({ checkpoints });
    expect(parse({}).data?.checkpoints).toEqual({
      max_proposed: 2,
      default: [],
    });
    expect(parse({ default: ['design', 'cost=5'] }).success).toBe(true);
    expect(parse({ default: ['design', 'Design'] }).success).toBe(false);
    // The same to a project, which would then refuse to start
    expect(parse({ default: ['the texts', 'the  texts '] }).success).toBe(
      false
    );
    expect(parse({ default: ['cost=x'] }).success).toBe(false);
    expect(parse({ max_proposed: -1 }).success).toBe(false);
  });
});
