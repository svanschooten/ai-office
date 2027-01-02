import type { Route } from '../route';
import { attachmentRoutes } from './attachments';
import { attachmentViewRoutes } from './attachment-views';
import { authRoutes } from './auth';
import { backupRoutes } from './backups';
import { benchmarkComparisonRoutes } from './benchmark-comparisons';
import { benchmarkRunRoutes } from './benchmark-runs';
import { benchmarkRoutes } from './benchmarks';
import { backendRoutes } from './backends';
import { providerRoutes } from './providers';
import { ceoRoutes } from './ceo';
import { checkpointRoutes } from './checkpoints';
import type { ApiDeps } from './deps';
import { desktopRoutes } from './desktop';
import { eventRoutes } from './events';
import { folderRoutes } from './folders';
import { jobRoutes } from './jobs';
import { routineRoutes } from './routines';
import { connectionRoutes } from './connections';
import { signInRoutes } from './sign-in';
import { lessonRoutes } from './lessons';
import { memoryRoutes } from './memory';
import { gitRoutes } from './git';
import { messageRoutes } from './messages';
import { messageTemplateRoutes } from './message-templates';
import { noteRoutes } from './notes';
import { notificationRoutes } from './notifications';
import { officeRoutes } from './office';
import { playbookRoutes } from './playbooks';
import { positionRoutes } from './positions';
import { projectRoutes } from './projects';
import { savePointRoutes } from './save-points';
import { settingsRoutes } from './settings';
import { webSearchRoutes } from './web-search';
import { workerRoutes } from './workers';

export type { ApiDeps, CeoApi } from './deps';

/** Every route of `/api/v1`; `describe` answers `/openapi.json`. */
export function apiRoutes(
  deps: ApiDeps,
  describe: () => unknown = () => ({})
): Route[] {
  return [
    ...officeRoutes(deps, describe),
    ...authRoutes(deps),
    ...eventRoutes(deps),
    ...projectRoutes(deps),
    ...attachmentRoutes(deps),
    ...attachmentViewRoutes(deps),
    ...jobRoutes(deps),
    ...routineRoutes(deps),
    ...connectionRoutes(deps),
    ...signInRoutes(deps),
    ...savePointRoutes(deps),
    ...checkpointRoutes(deps),
    ...desktopRoutes(deps),
    ...folderRoutes(deps),
    ...noteRoutes(deps),
    ...ceoRoutes(deps),
    ...workerRoutes(deps),
    ...messageRoutes(deps),
    ...notificationRoutes(deps),
    ...positionRoutes(deps),
    ...playbookRoutes(deps),
    ...lessonRoutes(deps),
    ...memoryRoutes(deps),
    ...gitRoutes(deps),
    ...benchmarkRoutes(deps),
    ...benchmarkComparisonRoutes(deps),
    ...benchmarkRunRoutes(deps),
    ...messageTemplateRoutes(deps),
    ...backendRoutes(deps),
    ...providerRoutes(deps),
    ...settingsRoutes(deps),
    ...backupRoutes(deps),
    ...webSearchRoutes(deps),
  ];
}
