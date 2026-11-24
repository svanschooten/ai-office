import { Machine, defineMachine } from './machine';

export type TeamState = 'proposed' | 'approved' | 'active' | 'disbanded';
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
