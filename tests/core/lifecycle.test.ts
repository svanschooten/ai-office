import { describe, expect, it } from 'vitest';
import {
  ACTIVE_PROJECT_STATES,
  InvalidTransition,
  PROJECT_MACHINE,
  ProjectEvent,
  ProjectState,
  TEAM_MACHINE,
  WORKER_MACHINE,
  can,
  eventTo,
  nextProjectState,
  transition,
} from '../../src/core/lifecycle';

describe('project lifecycle', () => {
  it('walks the happy path', () => {
    const path: [ProjectEvent, ProjectState][] = [
      ['submit', 'analyzing'],
      ['analyzed', 'proposed'],
      ['approve_team', 'staffing'],
      ['team_ready', 'planning'],
      ['plan_submitted', 'awaiting_plan_approval'],
      ['approve_plan', 'executing'],
      ['complete', 'completed'],
      ['archive', 'archived'],
    ];
    let state: ProjectState = 'draft';
    for (const [event, expected] of path) {
      state = nextProjectState(state, event);
      expect(state).toBe(expected);
    }
  });

  it('refuses a transition the table does not have', () => {
    expect(() => nextProjectState('proposed', 'approve_plan')).toThrow(
      InvalidTransition
    );
    expect(() => nextProjectState('executing', 'analyzed')).toThrow(
      /Cannot analyzed a project that is executing/
    );
    expect(() => nextProjectState('archived', 'pause')).toThrow(
      InvalidTransition
    );
  });

  it('lets every active state pause, fail and be cancelled', () => {
    for (const state of ACTIVE_PROJECT_STATES) {
      expect(nextProjectState(state, 'pause')).toBe('paused');
      expect(nextProjectState(state, 'fail')).toBe('failed');
      expect(nextProjectState(state, 'cancel')).toBe('cancelled');
    }
  });

  it('resumes to the state the project was paused from', () => {
    expect(nextProjectState('paused', 'resume', 'executing')).toBe('executing');
    expect(nextProjectState('paused', 'resume', 'planning')).toBe('planning');
    // Nothing saved, or something that cannot be resumed to: analyse again
    expect(nextProjectState('paused', 'resume')).toBe('analyzing');
    expect(nextProjectState('paused', 'resume', 'completed')).toBe('analyzing');
    expect(() => nextProjectState('executing', 'resume')).toThrow(
      InvalidTransition
    );
  });

  it('lets a failed project be evaluated again, but not a completed one', () => {
    expect(nextProjectState('failed', 'reevaluate')).toBe('analyzing');
    expect(() => nextProjectState('completed', 'reevaluate')).toThrow(
      InvalidTransition
    );
  });

  it('finds the event that leads to a named state', () => {
    expect(eventTo(PROJECT_MACHINE, 'proposed', 'staffing')).toBe(
      'approve_team'
    );
    expect(() => eventTo(PROJECT_MACHINE, 'proposed', 'completed')).toThrow(
      InvalidTransition
    );
  });
});

describe('team lifecycle', () => {
  it('goes proposed, approved, active, disbanded', () => {
    expect(transition(TEAM_MACHINE, 'proposed', 'approve')).toBe('approved');
    expect(transition(TEAM_MACHINE, 'approved', 'activate')).toBe('active');
    expect(transition(TEAM_MACHINE, 'active', 'disband')).toBe('disbanded');
    expect(can(TEAM_MACHINE, 'proposed', 'activate')).toBe(false);
    expect(can(TEAM_MACHINE, 'disbanded', 'approve')).toBe(false);
  });
});

describe('worker lifecycle', () => {
  it('moves between idle, working and waiting', () => {
    expect(transition(WORKER_MACHINE, 'hired', 'ready')).toBe('idle');
    expect(transition(WORKER_MACHINE, 'idle', 'start')).toBe('working');
    expect(transition(WORKER_MACHINE, 'working', 'wait')).toBe('waiting');
    expect(transition(WORKER_MACHINE, 'waiting', 'wake')).toBe('working');
    expect(transition(WORKER_MACHINE, 'working', 'finish')).toBe('idle');
  });

  it('cannot do anything once terminated, or start while paused', () => {
    expect(() => transition(WORKER_MACHINE, 'terminated', 'ready')).toThrow(
      InvalidTransition
    );
    expect(() => transition(WORKER_MACHINE, 'paused', 'start')).toThrow(
      InvalidTransition
    );
    expect(transition(WORKER_MACHINE, 'paused', 'resume')).toBe('idle');
  });
});
