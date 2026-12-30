import { Machine, defineMachine } from './machine';

/**
 * `waiting` is a worker blocked on a reply, a capacity slot, a sandbox or room for one.
 */
export type WorkerState =
  'hired' | 'idle' | 'working' | 'waiting' | 'paused' | 'terminated';

export type WorkerEvent =
  | 'ready'
  | 'start'
  | 'finish'
  | 'wait'
  | 'wake'
  | 'pause'
  | 'resume'
  | 'terminate';

export const WORKER_MACHINE: Machine<WorkerState, WorkerEvent> = defineMachine<
  WorkerState,
  WorkerEvent
>('worker', {
  hired: { ready: 'idle', pause: 'paused', terminate: 'terminated' },
  idle: {
    start: 'working',
    // Has work, but no slot to run it
    wait: 'waiting',
    pause: 'paused',
    terminate: 'terminated',
  },
  working: {
    finish: 'idle',
    wait: 'waiting',
    pause: 'paused',
    terminate: 'terminated',
  },
  waiting: {
    wake: 'working',
    finish: 'idle',
    pause: 'paused',
    terminate: 'terminated',
  },
  paused: { resume: 'idle', terminate: 'terminated' },
  terminated: {},
});
