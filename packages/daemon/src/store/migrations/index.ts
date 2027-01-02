import { migration001 } from './001-initial';
import { migration002 } from './002-events';
import { migration003 } from './003-lifecycle';
import { migration004 } from './004-messages';
import { migration005 } from './005-leases';
import { migration006 } from './006-waits';
import { migration007 } from './007-summaries';
import { migration008 } from './008-usage';
import { migration009 } from './009-project-managers';
import { migration010 } from './010-template-versions';
import { migration011 } from './011-office-state';
import { migration012 } from './012-tasks';
import { migration013 } from './013-team-proposals';
import { migration014 } from './014-doc-chunks';
import { migration015 } from './015-api-tokens';
import { migration016 } from './016-token-projects';
import { migration017 } from './017-task-checks';
import { migration018 } from './018-task-note-by';
import { migration019 } from './019-playbook-versions';
import { migration020 } from './020-lesson-proposals';
import { migration021 } from './021-task-loop-counts';
import { migration022 } from './022-project-ambiguities';
import { migration023 } from './023-project-named-by-user';
import { migration024 } from './024-auth-sessions';
import { migration025 } from './025-save-points';
import { migration026 } from './026-ignore-changes';
import { migration027 } from './027-accepted';
import { migration028 } from './028-on-computer';
import { migration029 } from './029-checkpoints';
import { migration030 } from './030-proposed-checkpoints';
import { migration031 } from './031-small-jobs';
import { migration032 } from './032-routines';
import { migration033 } from './033-memory';
import { migration034 } from './034-memory-proposals';
import { migration035 } from './035-own-git';
import { migration036 } from './036-connections';
import { migration037 } from './037-connection-calls';
import { migration038 } from './038-text-rule';
import { migration039 } from './039-service-questions';
import { migration040 } from './040-no-vector-index';
import { migration041 } from './041-phones';
import { migration042 } from './042-attachments';

/** A numbered schema change. Never edit one that has shipped; add a new one. */
export interface Migration {
  version: number;
  name: string;
  statements: readonly string[];
}

/** All migrations, in order. Versions must be 1, 2, 3, ... */
export const MIGRATIONS: readonly Migration[] = [
  migration001,
  migration002,
  migration003,
  migration004,
  migration005,
  migration006,
  migration007,
  migration008,
  migration009,
  migration010,
  migration011,
  migration012,
  migration013,
  migration014,
  migration015,
  migration016,
  migration017,
  migration018,
  migration019,
  migration020,
  migration021,
  migration022,
  migration023,
  migration024,
  migration025,
  migration026,
  migration027,
  migration028,
  migration029,
  migration030,
  migration031,
  migration032,
  migration033,
  migration034,
  migration035,
  migration036,
  migration037,
  migration038,
  migration039,
  migration040,
  migration041,
  migration042,
];
