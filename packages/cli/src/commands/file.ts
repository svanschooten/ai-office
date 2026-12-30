import * as fs from 'node:fs';
import * as path from 'node:path';
import { Command, Option } from 'commander';
import chalk from 'chalk';
import type { FileDownload } from '@svanschooten/ai-office-contract';
import { readCredentials } from '@svanschooten/ai-office-core/credentials';
import {
  DESKTOP_PROOF_FILE,
  EDITOR_IDS,
  EDITORS,
  type EditorId,
} from '@svanschooten/ai-office-core/desktop';
import { Outcome, Runner } from '../action';
import { CommandContext } from '../context';
import { UsageError } from '../errors';
import { LEFT_OUT, printable, printableText, table } from '../format';
import { overSsh } from '../notifier';

interface At {
  at?: string;
}

/** As the shell completes it, and as Windows writes it. */
const inProject = (given: string) =>
  (path.sep === '\\' ? given.replaceAll('\\', '/') : given)
    .replace(/^(\.\/)+/, '')
    .replace(/\/+$/, '');

function sizeOf(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(1)} kB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function list(
  context: CommandContext,
  given: string | undefined,
  { at }: At
): Promise<Outcome> {
  const folder = inProject(given ?? '');
  const data = await context.client.getProjectsByIdFiles(
    await context.requireProject(),
    { at, ...(folder === '' || folder === '.' ? {} : { folder }) }
  );
  const more = data.count - data.entries.length;
  return {
    data,
    text: [
      ...(data.count === 0
        ? ['No files.']
        : table(
            data.entries.map(({ path: file, type, size }) => ({
              Size: size === undefined ? type : sizeOf(size),
              Path: `${printable(file)}${type === 'folder' ? '/' : ''}`,
            }))
          )),
      ...(more > 0 ? [`and ${more} more`] : []),
      ...(data.leftOut.length === 0
        ? []
        : [
            '',
            'There, and not shown:',
            ...data.leftOut.map(
              l => `  ${printable(l.path)} (${LEFT_OUT[l.why]})`
            ),
          ]),
    ],
  };
}

async function show(
  context: CommandContext,
  given: string,
  { at }: At
): Promise<Outcome> {
  const file = inProject(given);
  const data = await context.client.getProjectsByIdFilesText(
    await context.requireProject(),
    { path: file, at }
  );
  if (data.text !== undefined) {
    return { data, text: printableText(data.text.replace(/\n$/, '')) };
  }
  const why = {
    large: `It is too long to show (${sizeOf(data.size)})`,
    binary: `It is not text (${sizeOf(data.size)})`,
    link: 'It is a link to another file',
  }[data.why ?? 'binary'];
  return {
    data,
    text:
      data.why === 'link'
        ? `${why}.`
        : `${why}. Save it on this computer with: ai-office file download ${printable(file)}`,
  };
}

/** Save a download on the user's own computer; what is there is asked about. */
export async function saveDownload(
  context: CommandContext,
  { name, size, content }: FileDownload,
  output: string | undefined
): Promise<Outcome> {
  // The name is of the project: it must not lead to another folder here
  const own = path.basename(name);
  const { cwd } = context.environment;
  let target = path.resolve(cwd, output ?? own);
  if (fs.statSync(target, { throwIfNoEntry: false })?.isDirectory() === true) {
    target = path.join(target, own);
  }
  if (!fs.existsSync(path.dirname(target))) {
    throw new UsageError(`There is no folder ${path.dirname(target)}`);
  }
  const write = async (flag: 'w' | 'wx'): Promise<Outcome> => {
    fs.writeFileSync(target, Buffer.from(content, 'base64'), { flag });
    return {
      data: { file: target, size },
      text: chalk.green(`Saved ${printable(target)} (${sizeOf(size)}).`),
    };
  };
  return fs.lstatSync(target, { throwIfNoEntry: false }) === undefined
    ? write('wx')
    : context.ifConfirmed(`replace ${printable(target)}`, () => write('w'));
}

async function download(
  context: CommandContext,
  given: string,
  { at, output }: At & { output?: string }
): Promise<Outcome> {
  return saveDownload(
    context,
    await context.client.getProjectsByIdFilesDownload(
      await context.requireProject(),
      { path: inProject(given), at }
    ),
    output
  );
}

const DOWNLOAD =
  'Save a copy here instead with: ai-office file download <path>';

/**
 * What shows the office that this CLI is on its computer. Only there can the
 * file be read that the office writes for it.
 */
export async function desktopProof(context: CommandContext): Promise<string> {
  const { client, environment, home } = context;
  if (!client.isLocal) {
    throw new UsageError(
      `This office is on another computer, and would open it there. ${DOWNLOAD}`
    );
  }
  if (overSsh(environment.env)) {
    throw new UsageError(
      `You are here over SSH, and it would open on the screen of this computer. ${DOWNLOAD}`
    );
  }
  await client.postDesktopProof();
  const proof = readCredentials(path.join(home, DESKTOP_PROOF_FILE));
  if (proof === undefined) {
    throw new UsageError(
      `This office has its data elsewhere, so it may be on another computer. ${DOWNLOAD}`
    );
  }
  return proof;
}

async function open(
  context: CommandContext,
  given: string,
  { editor }: { editor?: EditorId }
): Promise<Outcome> {
  const file = inProject(given);
  const projectId = await context.requireProject();
  const proof = await desktopProof(context);
  const data = await context.client.postProjectsByIdFilesEdit(projectId, {
    path: file,
    editor,
    proof,
  });
  return {
    data,
    text: chalk.green(`Opened ${printable(file)} in ${data.program}.`),
  };
}

async function reveal(
  context: CommandContext,
  given: string | undefined
): Promise<Outcome> {
  const file = inProject(given ?? '');
  const own = file === '' || file === '.';
  const projectId = await context.requireProject();
  const proof = await desktopProof(context);
  const data = await context.client.postProjectsByIdFilesShow(projectId, {
    ...(own ? {} : { path: file }),
    proof,
  });
  return {
    data,
    text: chalk.green(
      `Opened ${own ? "the project's folder" : `the folder of ${printable(file)}`} in the file browser.`
    ),
  };
}

async function editors(
  context: CommandContext,
  { use }: { use?: EditorId }
): Promise<Outcome> {
  const { client } = context;
  if (use !== undefined) {
    const { editors: found } = await client.getDesktop();
    if (!found.some(({ id }) => id === use)) {
      throw new UsageError(
        `${EDITORS[use]} was not found on the office's computer. Found: ${found.map(({ id }) => id).join(', ') || 'none'}`
      );
    }
    await client.patchSettings({ desktop: { editor: use } });
  }
  const data = await client.getDesktop();
  return {
    data,
    text: !data.available
      ? `${data.why ?? 'Nothing can be opened there'}.`
      : data.editors.length === 0
        ? `None found. The office knows: ${Object.values(EDITORS).join(', ')}.`
        : [
            ...table(
              data.editors.map(({ id, name }) => ({
                ID: id,
                Name: name,
                Used: id === data.editor ? 'yes' : '',
              }))
            ),
            ...(use === undefined && context.options.quiet !== true
              ? ['', 'Use another with: ai-office file editors --use <id>']
              : []),
          ],
  };
}

export const editorOption = (flags: string, description: string) =>
  new Option(flags, description).choices(EDITOR_IDS);

export function registerFileCommands(program: Command, run: Runner) {
  const file = program
    .command('file')
    .description(
      "See a project's files, also of an office on another machine (--project, or this folder's)"
    );
  const AT = ['--at <save-point>', 'As it was at a save point'] as const;

  file
    .command('list')
    .description('List what is in a folder of the project')
    .argument('[folder]', "By its path in the project (default: the project's)")
    .option(...AT)
    .action(run.action(list));

  file
    .command('show')
    .description('Show a text file')
    .argument('<path>', 'By its path in the project')
    .option(...AT)
    .action(run.action(show));

  file
    .command('download')
    .description('Save a file on this computer')
    .argument('<path>', 'By its path in the project')
    .option(...AT)
    .option('--output <path>', 'Where to (default: its name, in this folder)')
    .action(run.action(download));

  file
    .command('open')
    .description("Open a file in an editor, on the office's own computer")
    .argument('<path>', 'By its path in the project')
    .addOption(
      editorOption('--editor <id>', 'Another editor than the one in use')
    )
    .action(run.action(open));

  file
    .command('reveal')
    .description(
      "Show a file in the file browser, on the office's own computer"
    )
    .argument('[path]', "By its path in the project (default: the project's)")
    .action(run.action(reveal));

  file
    .command('editors')
    .description('List the editors the office found, or choose one')
    .addOption(editorOption('--use <id>', 'The editor to open files in'))
    .action(run.action(editors));
}
