import {BaseWorker} from "./BaseWorker";

export class CeoWorker extends BaseWorker {
  getDatabaseFilePath(): String {
    return this.config.ceo.db || `~/ai-office/ceo.db`;
  }

  getWorkerName(): String {
    return this.config.ceo.name || 'CEO';
  }
}
