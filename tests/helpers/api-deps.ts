import { BackendsStore } from '@svanschooten/ai-office-core/config/backends';
import type { HttpServerDeps } from '@svanschooten/ai-office-daemon/api/http-server';

/**
 * A service a test didn't set up: any use of it fails and says which, so
 * a test can't pass by reaching one it never meant to.
 */
function unused<T>(name: string): T {
  return new Proxy(
    {},
    {
      get: (_target, member) => {
        // Not a promise, and readable when a failing test prints it
        if (member === 'then' || typeof member === 'symbol') return undefined;
        return () => {
          throw new Error(
            `${name}.${String(member)} is not set up in this test`
          );
        };
      },
    }
  ) as T;
}

/**
 * Everything the HTTP server needs, each a stub that fails when used,
 * with the given services instead. A test passes what its routes use.
 */
export function testApiDeps(
  given: Partial<HttpServerDeps> = {}
): HttpServerDeps {
  return {
    auth: unused('auth'),
    daemon: unused('daemon'),
    office: unused('office'),
    ceo: unused('ceo'),
    backends: new BackendsStore({ backends: {} }),
    moveCeo: () => {
      throw new Error('moveCeo is not set up in this test');
    },
    backendUsers: async () => [],
    providerConnected: async () => {},
    scheduler: unused('scheduler'),
    templates: unused('templates'),
    playbooks: unused('playbooks'),
    benchmarks: unused('benchmarks'),
    benchmarkComparisons: unused('benchmarkComparisons'),
    benchmarkRunner: unused('benchmarkRunner'),
    desktop: unused('desktop'),
    desktopProofs: unused('desktopProofs'),
    lessons: unused('lessons'),
    lessonProposals: unused('lessonProposals'),
    messageTemplates: unused('messageTemplates'),
    settings: unused('settings'),
    phones: unused('phones'),
    connections: unused('connections'),
    signIns: unused('signIns'),
    webSearch: unused('webSearch'),
    secrets: unused('secrets'),
    keyVariablesFile: '/nonexistent/api-key-variables.txt',
    shutdownSeconds: () => 0,
    tasks: unused('tasks'),
    workers: unused('workers'),
    messages: unused('messages'),
    messageBus: unused('messageBus'),
    eventLog: unused('eventLog'),
    usage: unused('usage'),
    backups: unused('backups'),
    logsDir: '/nonexistent/ai-office-logs',
    diagnose: async () => [],
    ...given,
  };
}
