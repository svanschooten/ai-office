import { Machine, defineMachine } from './machine';

export const TEAM_STATES = [
  'proposed',
  'approved',
  'active',
  'disbanded',
] as const;
export type TeamState = (typeof TEAM_STATES)[number];
export type TeamEvent = 'approve' | 'activate' | 'disband';

export const TEAM_MACHINE: Machine<TeamState, TeamEvent> = defineMachine<
  TeamState,
  TeamEvent
>('team', {
  proposed: { approve: 'approved', disband: 'disbanded' },
  approved: { activate: 'active', disband: 'disbanded' },
  active: { disband: 'disbanded' },
  disbanded: {},
});
