/** What is asked of Google, and never more. */
const SCOPE = 'https://www.googleapis.com/auth/';

interface Right {
  scope: string;
  /** For the user, when it was not given. */
  text: string;
}

const right = (name: string, text: string): Right => ({
  scope: SCOPE + name,
  text,
});

const RIGHTS: Record<string, { read: Right[]; send: Right[] }> = {
  gmail: {
    read: [right('gmail.readonly', 'read your mail')],
    send: [right('gmail.compose', 'write drafts and send mail')],
  },
  'google-calendar': {
    read: [
      right('calendar.calendarlist.readonly', 'see the list of your calendars'),
      right('calendar.events.readonly', 'read your appointments'),
      right('calendar.events.freebusy', 'see when you are free or busy'),
    ],
    send: [right('calendar.events', 'add, change and delete appointments')],
  },
};

export function rightsOf(service: string, sending: boolean): Right[] {
  const { read, send } = RIGHTS[service]!;
  return sending ? [...read, ...send] : read;
}

export const sendsWith = (scopes: readonly string[]): boolean =>
  Object.values(RIGHTS).some(r => r.send.some(s => scopes.includes(s.scope)));
