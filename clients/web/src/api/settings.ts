/**
 * What the settings pages read: backends, providers, the CEO's model,
 * config.yaml, and the templates. Refreshed by `config.*` events (keys.ts).
 * Things that can be changed come with their version, to change them with
 * `ifMatch`.
 */
import { allPages } from '@svanschooten/ai-office-contract';
import { useQuery } from '@tanstack/vue-query';
import { computed, toValue, type MaybeRefOrGetter } from 'vue';
import { api } from './client';
import { keys } from './keys';
import type { JsonSchema } from '@/lib/settings-form';

export function useBackends(enabled: MaybeRefOrGetter<boolean> = true) {
  return useQuery({
    queryKey: keys.backends,
    queryFn: ({ signal }) => allPages(query => api.getBackends(query, { signal })),
    enabled: () => toValue(enabled),
  });
}

/** A backend's models; only once asked for, as it calls the provider. */
export function useModels(
  backend: MaybeRefOrGetter<string | undefined>,
  enabled: MaybeRefOrGetter<boolean> = true
) {
  return useQuery({
    queryKey: computed(() => keys.models(toValue(backend) ?? '')),
    queryFn: ({ signal }) =>
      allPages(query =>
        api.getBackendsByIdModels(toValue(backend)!, query, { signal })
      ),
    enabled: () => toValue(backend) !== undefined && toValue(enabled),
    retry: false,
    staleTime: 5 * 60_000,
  });
}

/**
 * What credit is left at a backend's provider, asked again while it is on
 * screen when the daemon says it may have a new reading.
 */
export function useCredit(backend: MaybeRefOrGetter<string>) {
  return useQuery({
    queryKey: computed(() => keys.credit(toValue(backend))),
    queryFn: ({ signal }) => api.getBackendsByIdCredit(toValue(backend), { signal }),
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: ({ state }) =>
      state.data === undefined
        ? 5 * 60_000
        : state.data.next_seconds !== undefined && state.data.next_seconds * 1000,
  });
}

export function useProviders() {
  return useQuery({
    queryKey: keys.providers,
    queryFn: async ({ signal }) => (await api.getProviders({ signal })).items,
  });
}

export function useWebSearch(enabled: MaybeRefOrGetter<boolean> = true) {
  return useQuery({
    queryKey: keys.webSearch,
    queryFn: ({ signal }) => api.getWebSearch({ signal }),
    enabled: () => toValue(enabled),
  });
}

/** What the daemon finds of its own installation; only once asked for, as it tries every backend. */
export function useDoctor() {
  return useQuery({
    queryKey: keys.doctor,
    // Each backend may take as long as its own timeout
    queryFn: async ({ signal }) => (await api.getOfficeDoctor({ signal, timeoutMs: 5 * 60_000 })).checks,
    enabled: false,
    retry: false,
    staleTime: Infinity,
  });
}

/** The backups in the folder for them; the office makes one each day, without telling. */
export function useBackups(enabled: MaybeRefOrGetter<boolean> = true) {
  return useQuery({
    queryKey: keys.backups,
    queryFn: ({ signal }) => api.getBackups({ signal }),
    enabled: () => toValue(enabled),
    // A disk that isn't connected stays so when asked again
    retry: false,
    staleTime: 0,
  });
}

/** Access tokens, those that ended included. */
export function useTokens() {
  return useQuery({
    queryKey: keys.tokens,
    queryFn: ({ signal }) => allPages(query => api.getTokens(query, { signal })),
    staleTime: 0,
  });
}

/** The browsers that are signed in. */
export function useBrowserSessions() {
  return useQuery({
    queryKey: keys.browserSessions,
    queryFn: ({ signal }) => allPages(query => api.getAuthSessions(query, { signal })),
    staleTime: 0,
  });
}

export const LOG_LINES = 200;

/** The end of the daemon's log, read again while it is looked at. */
export function useDaemonLog() {
  return useQuery({
    queryKey: keys.log,
    queryFn: async ({ signal }) => (await api.getOfficeLogs({ lines: LOG_LINES }, { signal })).lines,
    staleTime: 0,
    refetchInterval: 5000,
  });
}

export function useCeoModel() {
  return useQuery({
    queryKey: keys.ceo,
    queryFn: async ({ signal }) => {
      let etag: string | undefined;
      const ceo = await api.getCeo({ signal, onVersion: tag => (etag = tag) });
      return { ceo, etag };
    },
  });
}

/** The names new workers get. */
export function useNames() {
  return useQuery({
    queryKey: keys.names,
    queryFn: async ({ signal }) => {
      let etag: string | undefined;
      const { names } = await api.getSettingsNames({ signal, onVersion: tag => (etag = tag) });
      return { names, etag };
    },
  });
}

export function useSettings(enabled: MaybeRefOrGetter<boolean> = true) {
  return useQuery({
    queryKey: keys.settings,
    enabled: () => toValue(enabled),
    queryFn: async ({ signal }) => {
      let etag: string | undefined;
      const view = await api.getSettings({ signal, onVersion: tag => (etag = tag) });
      return { view, etag };
    },
  });
}

/**
 * The shape of `config.yaml` and of a position template as the running daemon
 * describes them, from its own `openapi.json`: the forms follow the daemon it talks to.
 */
export function useSettingsSchema() {
  return useQuery({
    queryKey: keys.settingsSchema,
    queryFn: async ({ signal }) => {
      const doc = (await api.getOpenapiJson({ signal })) as {
        components?: { schemas?: Record<string, JsonSchema> };
      };
      const schemas = doc.components?.schemas ?? {};
      return {
        settings: schemas['Settings']?.properties?.['settings'] ?? { type: 'object' },
        /** A position template; a daemon before 0.3.0 doesn't describe it. */
        position: schemas['PositionTemplate'],
        definitions: schemas,
      };
    },
    staleTime: Infinity,
  });
}

export function usePlaybooks(enabled: MaybeRefOrGetter<boolean> = true) {
  return useQuery({
    queryKey: keys.playbooks,
    queryFn: ({ signal }) => allPages(query => api.getPlaybooks(query, { signal })),
    enabled: () => toValue(enabled),
  });
}

/** A playbook, with the text a worker reads. */
export function usePlaybook(id: MaybeRefOrGetter<string | undefined>) {
  return useQuery({
    queryKey: computed(() => keys.playbook(toValue(id) ?? '')),
    queryFn: ({ signal }) => api.getPlaybooksById(toValue(id)!, {}, { signal }),
    enabled: () => toValue(id) !== undefined,
  });
}

export function usePositionDetail(id: MaybeRefOrGetter<string | undefined>) {
  return useQuery({
    queryKey: computed(() => keys.positionDetail(toValue(id) ?? '')),
    queryFn: async ({ signal }) => {
      let etag: string | undefined;
      const position = await api.getPositionsById(
        toValue(id)!,
        {},
        { signal, onVersion: tag => (etag = tag) }
      );
      return { position, etag };
    },
    enabled: () => toValue(id) !== undefined,
  });
}

export function useMessageTemplates() {
  return useQuery({
    queryKey: keys.messageTemplates,
    queryFn: ({ signal }) => api.getMessageTemplates({ signal }),
  });
}

export function useMessageTemplate(id: MaybeRefOrGetter<string | undefined>) {
  return useQuery({
    queryKey: computed(() => keys.messageTemplate(toValue(id) ?? '')),
    queryFn: async ({ signal }) => {
      let etag: string | undefined;
      const template = await api.getMessageTemplatesById(toValue(id)!, {
        signal,
        onVersion: tag => (etag = tag),
      });
      return { template, etag };
    },
    enabled: () => toValue(id) !== undefined,
  });
}
