
export abstract class BaseWorker {
  protected config: any;
  protected db: any;
  protected messageBus: any;
  protected office: any;
  protected workerName: String;

  getWorkerName(): String {
    return this.workerName;
  }

  getDatabaseFilePath(): String {
    return `${this.config.projectRoot}/.ai-office/${this.workerName}.db`;
  }
}
