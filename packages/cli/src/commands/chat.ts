/** `worker chat`: talking with a worker while seeing what it does. */
import { Command } from 'commander';
import chalk from 'chalk';
import { ApiEvent, ApiRequestError, Message, Worker } from '../api/client';
import { listTasks } from '../api/lists';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { UsageError } from '../errors';
import { followEvents } from '../follow';
import { excerpt } from '../format';

/** How long to wait for answers once there is nothing more to send. */
const REPLY_TIMEOUT_MS = 5 * 60_000;

/** One conversation: what was sent and still waits for an answer. */
class Chat {
  private readonly waiting = new Set<string>();
  private readonly shown = new Set<string>();
  private answered: (() => void) | undefined;
  readonly ended = new AbortController();

  constructor(
    private readonly context: CommandContext,
    private readonly worker: Worker,
    private readonly prompt: () => void
  ) {}

  private say(data: object, text: string): void {
    this.context.stream(data, text);
    this.prompt();
  }

  async send(markdown: string): Promise<void> {
    const { id } = await this.context.client.postMessages({
      to: `worker:${this.worker.id}`,
      subject: excerpt(markdown, 60),
      markdown,
      // A request is answered with what comes of it
      intent: 'request',
      projectId: this.worker.projectId,
    });
    // The answer may have arrived before the id did
    if (!this.shown.has(id)) this.waiting.add(id);
    if (this.context.json) this.say({ type: 'sent', id, markdown }, '');
  }

  async showTask(): Promise<void> {
    const { id, name, projectId } = this.worker;
    const tasks =
      projectId === undefined
        ? []
        : await listTasks(this.context.client, projectId);
    const current = tasks.filter(
      t => t.owner === id && !['done', 'cancelled', 'todo'].includes(t.status)
    );
    this.say(
      { type: 'tasks', tasks: current },
      current.length === 0
        ? `${name} has no task at hand.`
        : current.map(t => `${t.id} ${t.status}: ${t.title}`).join('\n')
    );
  }

  async handle(event: ApiEvent): Promise<void> {
    const data = (event.data ?? {}) as Record<string, string | undefined>;
    const { id, name } = this.worker;
    if (event.type === 'message.sent') {
      if (data['from'] !== `worker:${id}` || data['to'] !== 'user') return;
      let reply: Message;
      try {
        reply = await this.context.client.getMessagesById(data['messageId']!);
      } catch (error) {
        // One that can't be read (gone, or outside the token's projects)
        // ends nothing; the daemon being away is the stream's to retry
        if (!(error instanceof ApiRequestError) || error.status >= 500) {
          throw error;
        }
        this.context.notice(
          `${name} answered, but the answer can't be read: ${error.message}`
        );
        return;
      }
      this.say(
        { type: 'reply', message: reply },
        `${chalk.cyan(`${name}:`)} ${reply.markdown}`
      );
      if (reply.replyTo !== undefined) {
        this.shown.add(reply.replyTo);
        this.waiting.delete(reply.replyTo);
        if (this.waiting.size === 0) this.answered?.();
      }
      return;
    }
    if (event.worker_id !== id) return;
    if (event.type === 'worker.status_changed') {
      this.say(
        { type: 'state', from: data['from'], to: data['to'] },
        chalk.gray(`· ${name} is ${data['to']}`)
      );
    } else if (event.type === 'worker.terminated') {
      this.say({ type: 'terminated' }, chalk.yellow(`${name} was terminated.`));
      this.ended.abort();
    }
  }

  /** Until every message sent has its answer, or there is no use waiting. */
  async drain(signal: AbortSignal, timeoutMs: number): Promise<boolean> {
    if (this.waiting.size === 0) return true;
    return new Promise(resolve => {
      const finish = (done: boolean) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', gaveUp);
        resolve(done);
      };
      const gaveUp = () => finish(false);
      const timer = setTimeout(gaveUp, timeoutMs);
      signal.addEventListener('abort', gaveUp);
      this.answered = () => finish(true);
    });
  }
}

async function chat(context: CommandContext, name: string) {
  const source = context.environment.io.lines?.();
  if (source === undefined) throw new UsageError('There is nothing to read');
  const stop = new AbortController();
  try {
    const worker = await context.client.getWorkersById(name);
    const talk = new Chat(context, worker, () => source.prompt());
    const signal = AbortSignal.any([
      context.interrupted,
      stop.signal,
      talk.ended.signal,
    ]);
    signal.addEventListener('abort', () => source.close());

    // Nothing is sent before the answers can be heard
    let opened!: () => void;
    const open = new Promise<void>(resolve => (opened = resolve));
    const following = followEvents(
      context.client,
      { types: 'message.sent,worker.status_changed,worker.terminated' },
      event => talk.handle(event),
      { signal, onOpen: opened, onNotice: text => context.notice(text) }
    );
    // If it fails, stop reading too
    following.catch(() => stop.abort());
    await Promise.race([open, following]);

    context.notice(
      `Chatting with ${worker.name} (${worker.position}). /task shows its task, /quit leaves.`
    );
    source.prompt();
    let quit = false;
    for await (const line of source) {
      const text = line.trim();
      if (text === '/quit') {
        quit = true;
        break;
      }
      if (text === '/task') await talk.showTask();
      else if (text.startsWith('/')) {
        context.notice('Commands: /task, /quit');
      } else if (text !== '') await talk.send(text);
      if (signal.aborted) break;
      source.prompt();
    }
    // Input that ran out, as piped questions do, still wants its answers;
    // Ctrl+C means leave now, as /quit does
    const complete =
      quit ||
      source.interrupted?.() === true ||
      signal.aborted ||
      (await talk.drain(signal, REPLY_TIMEOUT_MS));
    stop.abort();
    await following;
    if (!complete && !context.interrupted.aborted) {
      throw new Error(`${worker.name} has not answered yet`);
    }
  } finally {
    stop.abort();
    source.close();
  }
}

export function registerChatCommand(worker: Command, run: Runner) {
  worker
    .command('chat <name>')
    .description(
      'Talk with a worker and see its replies and states (/task, /quit)'
    )
    .action(run.action(chat));
}
