import {CeoWorker} from "./CeoWorker";
import {TemplateWorker} from "./TemplateWorker";
import {BaseWorker} from "./BaseWorker";
import {SpecialistWorker} from "./SpecialistWorker";

export class MessageBus {
  register(worker: BaseWorker) {
    switch (typeof worker) {
      case CeoWorker:
        // TODO: Handle CeoWorker registration
        break;
      case TemplateWorker:
        // TODO: Handle TemplateWorker registration
        break;
      case SpecialistWorker:
        // TODO: Handle TemplateWorker registration
        break;
      default:
        throw new Error('Unsupported worker type');
    }
  }
}
