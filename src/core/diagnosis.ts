/** What `doctor` reports: one line per thing checked. */
export const CHECK_STATUSES = ['ok', 'warn', 'fail'] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];

export interface Check {
  /** What was checked, e.g. `backend openai`. */
  name: string;
  status: CheckStatus;
  /** What was found and, if something is wrong, what to do. */
  message: string;
}
