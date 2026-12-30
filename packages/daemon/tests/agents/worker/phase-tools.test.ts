import { describe, it, expect } from 'vitest';
import { phaseTools } from '../../../src/agents/worker/phase-tools';

const all = [
  'read_file',
  'submit_plan',
  'task_create',
  'task_update',
  'task_assign',
  'project_complete',
];

describe("a project manager's tools by phase", () => {
  it('leaves out only project_complete until the plan is approved', () => {
    for (const status of [
      'staffing',
      'planning',
      'awaiting_plan_approval',
    ] as const) {
      expect(phaseTools(all, status)).toEqual([
        'read_file',
        'submit_plan',
        'task_create',
        'task_update',
        'task_assign',
      ]);
    }
  });

  it('leaves out submit_plan once the plan is approved', () => {
    expect(phaseTools(all, 'executing')).toEqual([
      'read_file',
      'task_create',
      'task_update',
      'task_assign',
      'project_complete',
    ]);
  });

  it('offers the tools for checkpoints only where they are of use', () => {
    const tools = [...all, 'checkpoint_propose', 'checkpoint_place'];
    expect(phaseTools(tools, 'completed')).toEqual(all);
    expect(phaseTools(tools, 'planning', { propose: true })).toEqual([
      ...all.filter(tool => tool !== 'project_complete'),
      'checkpoint_propose',
    ]);
    expect(phaseTools(tools, 'executing', { place: true })).toContain(
      'checkpoint_place'
    );
  });

  it('keeps every tool when the phase is unknown or needs them all', () => {
    expect(phaseTools(all, undefined)).toBeUndefined();
    expect(phaseTools(all, 'completed')).toBeUndefined();
    expect(phaseTools(['read_file'], 'planning')).toBeUndefined();
  });
});
