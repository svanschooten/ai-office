import {BaseWorker} from "./BaseWorker";

export class TemplateWorker extends BaseWorker {
  getDatabaseFilePath(): String {
    return `${this.config.projectRoot}/.ai-office/${this.workerName}.db`;
  }
}
