import { InvalidTransition } from '../../core/lifecycle';
import { Router, Request, Response } from 'express';
import type { InboxService } from '../../core/services';
import type { MessageBus } from '../../core/message-bus';

/**
 * Resource for managing the office inbox (questions, approvals, etc.).
 */
export class InboxResource {
  constructor(
    private inbox: InboxService,
    private messageBus: MessageBus
  ) {}

  public getRouter(): Router {
    const router = Router();

    /**
     * @openapi
     * /inbox:
     *   get:
     *     summary: List all pending items in the inbox
     */
    router.get('/', async (_req: Request, res: Response) => {
      res.json(await this.inbox.listInbox());
    });

    /**
     * @openapi
     * /inbox/publish:
     *   post:
     *     summary: Publish a message to the Message Bus
     */
    router.post('/publish', async (req: Request, res: Response) => {
      const messageBus = this.messageBus;

      try {
        await messageBus.publish(req.body);
        return res.status(204).send();
      } catch (error) {
        return res.status(400).json({
          error: error instanceof Error ? error.message : String(error),
        });
      }
    });

    /**
     * @openapi
     * /inbox/respond:
     *   post:
     *     summary: Respond to an inbox item
     */
    router.post('/respond', async (req: Request, res: Response) => {
      const { messageId, response } = req.body;

      if (!messageId || !response) {
        return res
          .status(400)
          .json({ error: 'messageId and response are required' });
      }

      try {
        await this.inbox.respondToInbox(messageId, response);
        return res.status(204).send();
      } catch (error) {
        return res.status(error instanceof InvalidTransition ? 409 : 400).json({
          error: error instanceof Error ? error.message : String(error),
        });
      }
    });

    /**
     * @openapi
     * /inbox/dismiss:
     *   post:
     *     summary: Dismiss an inbox item
     */
    router.post('/dismiss', async (req: Request, res: Response) => {
      const { messageId } = req.body;

      if (!messageId) {
        return res.status(400).json({ error: 'messageId is required' });
      }

      try {
        await this.inbox.dismissInboxItem(messageId);
        return res.status(204).send();
      } catch (error) {
        return res.status(error instanceof InvalidTransition ? 409 : 400).json({
          error: error instanceof Error ? error.message : String(error),
        });
      }
    });

    return router;
  }
}
