/** Shell completion, made from the commands themselves. */
import { Command } from 'commander';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { UsageError } from '../errors';

export interface CommandNode {
  /** The words that lead here, e.g. `['project', 'show']`. */
  path: string[];
  /** The commands below it. */
  commands: { name: string; description: string }[];
  /** The long options it takes, the global ones included. */
  options: string[];
}

/** Every command of the program, itself first. */
export function commandTree(program: Command): CommandNode[] {
  const globals = program.options.flatMap(o => o.long ?? []);
  const walk = (command: Command, path: string[]): CommandNode[] => {
    const below = command
      .createHelp()
      .visibleCommands(command)
      .filter(c => c.name() !== 'help');
    const own = command.options.flatMap(o => o.long ?? []);
    return [
      {
        path,
        commands: below.map(c => ({
          name: c.name(),
          description: c.description(),
        })),
        options: Array.from(new Set([...own, ...globals, '--help'])),
      },
      ...below.flatMap(c => walk(c, [...path, c.name()])),
    ];
  };
  return walk(program, []);
}

const words = (node: CommandNode) =>
  [...node.commands.map(c => c.name), ...node.options].join(' ');

/** Shared by bash and zsh: which command the words so far lead to. */
function pathCases(nodes: readonly CommandNode[]): string {
  const paths = nodes.filter(n => n.path.length > 0);
  return paths.map(n => `"${n.path.join(' ')}"`).join('|');
}

function replies(nodes: readonly CommandNode[]): string {
  return nodes
    .map(n => `    "${n.path.join(' ')}") reply="${words(n)}" ;;`)
    .join('\n');
}

function bash(name: string, nodes: readonly CommandNode[]): string {
  const fn = `_${name.replace(/\W/g, '_')}`;
  return `# ${name} completion for bash. Load with:
#   source <(${name} completion bash)
${fn}() {
  local path="" next word reply i
  for ((i = 1; i < COMP_CWORD; i++)); do
    word="\${COMP_WORDS[i]}"
    next="\${path:+$path }$word"
    case "$next" in
    ${pathCases(nodes)}) path="$next" ;;
    esac
  done
  case "$path" in
${replies(nodes)}
  esac
  COMPREPLY=($(compgen -W "$reply" -- "\${COMP_WORDS[COMP_CWORD]}"))
}
complete -o default -F ${fn} ${name}
`;
}

function zsh(name: string, nodes: readonly CommandNode[]): string {
  const fn = `_${name.replace(/\W/g, '_')}`;
  return `#compdef ${name}
# ${name} completion for zsh. Load with:
#   source <(${name} completion zsh)
${fn}() {
  local cmdpath="" next reply i
  for ((i = 2; i < CURRENT; i++)); do
    next="\${cmdpath:+$cmdpath }\${words[i]}"
    case "$next" in
    ${pathCases(nodes)}) cmdpath="$next" ;;
    esac
  done
  case "$cmdpath" in
${replies(nodes)}
  esac
  compadd -- \${=reply}
}
compdef ${fn} ${name}
`;
}

const quoted = (text: string) => `'${text.replace(/['\\]/g, '\\$&')}'`;

function fish(name: string, nodes: readonly CommandNode[]): string {
  const lines = nodes.flatMap(node => {
    // Offered once its words were given, and none of the commands below
    const seen = node.path.map(w => `__fish_seen_subcommand_from ${w}`);
    const none =
      node.commands.length === 0
        ? []
        : [
            `not __fish_seen_subcommand_from ${node.commands.map(c => c.name).join(' ')}`,
          ];
    const condition = [...seen, ...none].join('; and ');
    const when = condition === '' ? '' : ` -n ${quoted(condition)}`;
    return [
      ...node.commands.map(
        c =>
          `complete -c ${name}${when} -a ${quoted(c.name)} -d ${quoted(c.description)}`
      ),
      ...node.options.map(
        o => `complete -c ${name}${when} -l ${o.replace(/^--/, '')}`
      ),
    ];
  });
  return `# ${name} completion for fish. Load with:
#   ${name} completion fish | source
${Array.from(new Set(lines)).join('\n')}
`;
}

const SHELLS = { bash, zsh, fish };

export function completionScript(program: Command, shell: string): string {
  if (!Object.hasOwn(SHELLS, shell)) {
    throw new UsageError(`Unknown shell "${shell}": use bash, zsh or fish`);
  }
  return SHELLS[shell as keyof typeof SHELLS](
    program.name(),
    commandTree(program)
  );
}

export function registerCompletionCommand(program: Command, run: Runner) {
  program
    .command('completion')
    .description('Print a shell completion script')
    .argument('<shell>', 'bash, zsh or fish')
    .action(
      run.action(async (_context: CommandContext, shell: string) => {
        const script = completionScript(program, shell);
        return { data: { shell, script }, text: script.trimEnd() };
      })
    );
}
