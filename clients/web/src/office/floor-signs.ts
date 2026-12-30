/**
 * What the things on the floor shown say about the office (signs.ts). Each
 * floor's data is asked for only while it is shown.
 */
import type { WebSearch } from '@svanschooten/ai-office-contract';
import { computed, type Ref } from 'vue';
import { may } from '@/api/client';
import { waits } from '@/lib/result';
import { useLessonProposals, useMemoryProposals, useNotesOf, usePositions, useRoutines, useSnapshot, useStatus, useTasksOf, useUsages } from '@/api/queries';
import { useBackends, usePlaybooks, useWebSearch } from '@/api/settings';
import { useBin } from './bin';
import { projectsOf, type Building, type Floor } from './model';
import { aboutRoom, type RoomKind } from './rooms';
import { archivedOf, benchesOf, bindersOf, booksOf, calendarOf, cratesOf, drawersOf, metersOf, racksOf, signOf, type Signs } from './signs';

/** A service without its key finds nothing either. */
const canSearch = ({ service, key_source }: WebSearch) => service !== null && key_source !== 'none';

export function useFloorSigns(
  building: Readonly<Ref<Building | undefined>>,
  floor: Readonly<Ref<Floor | undefined>>,
  /** There is a note at the reception. */
  unread: Readonly<Ref<boolean>>
) {
  const snapshot = useSnapshot();
  const status = useStatus();
  const on = (kind: RoomKind) => computed(() => floor.value?.kind === kind);
  /** The projects, on the floor that has a thing for each. */
  const projectsOn = (kind: RoomKind) => computed(() => (floor.value?.kind === kind ? projectsOf(building.value!) : []));

  const inLobby = on('lobby');
  const { fresh: undeliverable } = useBin(() => inLobby.value);

  const planned = useRoutines(inLobby);
  const routines = computed(() => planned.data.value ?? []);
  /** Those the office stopped: they wait for the user. */
  const stopped = computed(() => routines.value.filter(r => r.status === 'stopped').length);

  // Accounting's meters, and the sign of a project's floor
  const metered = projectsOn('accounting');
  const here = computed(() => floor.value?.project);
  const usages = useUsages(() => (here.value === undefined ? metered.value.map(p => p.id) : [here.value.id]));
  const meters = computed(() => metersOf(metered.value, usages.value));

  const tested = projectsOn('lab');
  const { tasks: boards, errors: unreadable } = useTasksOf(() => tested.value.map(p => p.id));
  const benches = computed(() => benchesOf(tested.value, boards.value, unreadable.value));

  // The playbooks take the `admin` scope
  const inLibrary = on('library');
  const playbooks = usePlaybooks(() => inLibrary.value && may('admin'));
  const books = computed(() => (inLibrary.value ? booksOf(playbooks.data.value ?? []) : []));
  const noted = projectsOn('library');
  const { notes, errors: notesErrors } = useNotesOf(() => noted.value.map(p => p.id));
  const binders = computed(() => bindersOf(noted.value, notes.value, notesErrors.value));
  const drafts = useLessonProposals(inLibrary);
  const proposals = computed(() => (inLibrary.value ? (drafts.data.value?.length ?? 0) : 0));

  const suggested = useMemoryProposals(on('penthouse'));
  const facts = computed(() => suggested.data.value?.items.length ?? 0);

  // HR and the engine room take the `admin` scope, as what is asked for here does
  const inHr = on('hr');
  const positions = usePositions(() => inHr.value);
  const drawers = computed(() => (inHr.value ? drawersOf(positions.data.value?.values() ?? [], building.value!.people) : []));
  const inEngine = on('engine');
  const backends = useBackends(inEngine);
  const webSearch = useWebSearch(inEngine);
  const racks = computed(() => (inEngine.value ? racksOf(backends.data.value ?? [], status.data.value) : []));
  const unready = computed(() => inEngine.value && webSearch.data.value !== undefined && !canSearch(webSearch.data.value));

  /** They have no floor any more. */
  const archived = computed(() => archivedOf(snapshot.data.value?.projects ?? []));
  const inArchive = on('archive');
  const crates = computed(() => (inArchive.value ? cratesOf(archived.value) : []));

  /** What the lobby's table has for the user to look at. */
  const delivered = computed(() => (building.value?.floors ?? []).filter(f => f.project !== undefined && waits(f.project)).length);

  const signs = computed<Signs | undefined>(() => {
    if (building.value === undefined || floor.value === undefined || !aboutRoom(floor.value.kind).shows) return undefined;
    const { waiting, floors } = building.value;
    return {
      tray: waiting.length,
      thinking: floor.value.people.some(p => p.role === 'ceo' && p.status === 'working'),
      note: unread.value,
      undeliverable: undeliverable.value,
      plaques: floors.filter(f => f.project?.status === 'completed').length,
      delivered: delivered.value,
      routines: calendarOf(routines.value),
      meters: meters.value,
      ...(here.value === undefined ? {} : { sign: signOf(here.value, usages.value.get(here.value.id)) }),
      drawers: drawers.value,
      crates: crates.value,
      racks: racks.value,
      benches: benches.value,
      playbooks: books.value,
      notes: binders.value,
      proposals: proposals.value,
      facts: facts.value,
      unready: unready.value,
      requests: waiting.filter(w => w.kind === 'staff').length,
    };
  });
  /** What hangs or stands in a row, one for each of something: each has a name. */
  const hung = computed(() =>
    [meters, drawers, crates, racks, benches, books, binders].flatMap(row => row.value.map(({ opens, name }) => ({ opens, name })))
  );
  return { signs, hung, undeliverable, proposals, facts, delivered, stopped, archived };
}
