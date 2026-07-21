import { Router, Request, Response } from 'express';
import { Office } from '../../orchestration/office';

/**
 * Resource for managing the office inbox (questions, approvals, etc.).
 */
export class InboxResource {
  constructor(private office: Office) {}

  public getRouter(): Router {
    const router = Router();

    /**
     * @openapi
     * /inbox:
     *   get:
     *     summary: List all pending items in the inbox
     */
    router.get('/', async (_req: Request, res: Response) => {
      res.json(await this.office.listInbox());
    });

    /**
     * @openapi
     * /inbox/publish:
     *   post:
     *     summary: Publish a message to the Message Bus
     */
    router.post('/publish', async (req: Request, res: Response) => {
      const messageBus = this.office.getMessageBus();
      if (!messageBus) {
        return res.status(500).json({ error: 'Message Bus not initialized' });
      }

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
        await this.office.respondToInbox(messageId, response);
        return res.status(204).send();
      } catch (error) {
        return res.status(400).json({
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
        await this.office.dismissInboxItem(messageId);
        return res.status(204).send();
      } catch (error) {
        return res.status(400).json({
          error: error instanceof Error ? error.message : String(error),
        });
      }
    });

    return router;
  }
}
