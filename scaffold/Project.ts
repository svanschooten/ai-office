import {BaseWorker} from "./BaseWorker";

export class Project {
  constructor(name: string, description: string, path: string, team: BaseWorker[]) {
    // TODO Initialize project and <project root>/.ai-office/ directory
    // TODO Initialize project LanceDB instance under <project root>/.ai-office/lancedb.db
    // TODO If the global config option for per project embedder is enabled: initialize Embedder instance under <project root>/.ai-office/embeddings.db
    // TODO if the global config option for per project embedder is NOT enabled: connect to office instance's Embedder instance
    // TODO start chokidar file watcher for the markdown files in the project .ai-office directory: <project root>/.ai-office/**/*.md
  }
}
