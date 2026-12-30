import { describe, expect, it } from 'vitest';
import { proposalLines } from '../src/commands/approve-team';

describe('a proposal shown', () => {
  it('marks a slot whose position opens the network', () => {
    const slot = {
      role: 'worker' as const,
      template_version: 'v',
      variables: {},
      backend: 'b',
      model: 'm',
      reason: 'r',
    };
    const lines = proposalLines({
      projectId: 'p',
      teamId: 'team-p',
      status: 'proposed',
      project_managers: 0,
      slots: [
        { ...slot, slot_id: 'a-1', template_id: 'a', network: 'egress' },
        { ...slot, slot_id: 'b-1', template_id: 'b' },
      ],
    });

    expect(lines[1]).toContain('[opens the internet]');
    expect(lines[2]).not.toContain('network');
    expect(lines).toHaveLength(3);
  });

  it('says when one worker can do it, and how', () => {
    const lines = proposalLines({
      projectId: 'p',
      teamId: 'team-p',
      status: 'proposed',
      project_managers: 0,
      slots: [],
      smallJob: true,
    });
    expect(lines.at(-1)).toContain('ai-office job from-project p');
  });
});
