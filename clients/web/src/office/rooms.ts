/** The kinds of floor there are, and what each is (design/GAME.md, "Floors"). */

export type RoomKind =
  | 'roof'
  | 'penthouse'
  | 'accounting'
  | 'hr'
  | 'library'
  | 'project'
  | 'lab'
  | 'lounge'
  | 'lobby'
  | 'archive'
  | 'engine';

/** The parts the elevator panel separates: above, the projects, below them, and the basement. */
export type Part = 'top' | 'projects' | 'bottom' | 'basement';

interface About {
  /** Beside the drawing: what the floor is for. */
  about?: string;
  /** In place of who is there. */
  nobody: string;
  /** Its things show something of the office (signs.ts). */
  shows: boolean;
}

export interface Room extends About {
  kind: Exclude<RoomKind, 'project'>;
  part: Part;
  name: string;
  /** Its use needs the `admin` scope. */
  admin?: boolean;
}

/** The floors that are always there, from the roof down; the projects go between. */
export const ROOMS: readonly Room[] = [
  {
    kind: 'roof',
    part: 'top',
    name: 'Roof terrace',
    about: 'Out in the air: some workers take their break here, and leave when there is work.',
    nobody: 'Nobody takes the air now.',
    shows: false,
  },
  {
    kind: 'penthouse',
    part: 'top',
    name: 'Penthouse',
    about: 'The CEO works here. What waits for you lands in your tray. The notebook has what the office remembers of you: a slip in it is a suggestion that waits.',
    nobody: "Your token doesn't show the CEO.",
    shows: true,
  },
  {
    kind: 'accounting',
    part: 'top',
    name: 'Accounting',
    about: 'A meter per project shows how much of its budget is used.',
    nobody: 'Nobody works here: the office keeps its own books.',
    shows: true,
  },
  {
    kind: 'hr',
    part: 'top',
    name: 'HR',
    admin: true,
    about:
      'A drawer per position holds its template; it is ajar while someone holds the position. Teams ask for more staff on the pinboard.',
    nobody: 'Nobody works here: you hire, on what the CEO and the teams propose.',
    shows: true,
  },
  {
    kind: 'library',
    part: 'top',
    name: 'Library',
    about:
      'The playbooks, a binder per project with what its workers wrote down, and the lessons: a paper in the tray there is a draft that waits for you.',
    nobody: 'Nobody works here: workers get what they need to read with their work.',
    shows: true,
  },
  {
    kind: 'lab',
    part: 'bottom',
    name: 'Test lab',
    about: 'A bench per project: work that is handed in is checked here, if the project has checks. The board compares models.',
    nobody: 'Nobody works here: the checks run by themselves.',
    shows: true,
  },
  {
    kind: 'lounge',
    part: 'bottom',
    name: 'Lounge',
    about: 'Workers come here when they have had nothing to do for a minute, and leave when there is work.',
    nobody: 'Nobody is here.',
    shows: false,
  },
  {
    kind: 'lobby',
    part: 'bottom',
    name: 'Lobby',
    about: 'Whoever is hired comes in here, and whoever leaves goes out. The calendar has the routines.',
    nobody: 'Nobody stays here: people only come and go.',
    shows: true,
  },
  {
    kind: 'archive',
    part: 'basement',
    name: 'Archive',
    about: 'A box per archived project, and the cabinets with everything the office recorded.',
    nobody: 'Nobody works here: what comes in stays as it is.',
    shows: true,
  },
  {
    kind: 'engine',
    part: 'basement',
    name: 'Engine room',
    admin: true,
    about:
      'A rack per backend: its lights are on while it works, and red when it is not used. A card on the workbench means that a tool needs setting up.',
    nobody: 'Nobody works here: the machines do.',
    shows: true,
  },
];

/** Each project has a floor of its own. */
const PROJECT: About = { nobody: 'Nobody is here now.', shows: true };

export const aboutRoom = (kind: RoomKind): About => ROOMS.find(r => r.kind === kind) ?? PROJECT;
