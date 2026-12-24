/**
 * What the settings pages read: backends, providers, the CEO's model,
 * config.yaml, and the templates. Refreshed by `config.*` events (keys.ts).
 * Things that can be changed come with their version, to change them with
 * `ifMatch`.
 */
import { allPages } from '@ai-office/contract';
import { useQuery } from '@tanstack/vue-query';
import { computed, toValue, type MaybeRefOrGetter } from 'vue';
import { api } from './client';
import { keys } from './keys';
import type { JsonSchema } from '@/lib/settings-form';

export function useBackends() {
  return useQuery({
    queryKey: keys.backends,
    queryFn: ({ signal }) => allPages(query => api.getBackends(query, { signal })),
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

export function useProviders() {
  return useQuery({
    queryKey: keys.providers,
    queryFn: async ({ signal }) => (await api.getProviders({ signal })).items,
  });
}

export function useWebSearch() {
  return useQuery({
    queryKey: keys.webSearch,
    queryFn: ({ signal }) => api.getWebSearch({ signal }),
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

export function useSettings() {
  return useQuery({
    queryKey: keys.settings,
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

export function usePlaybooks() {
  return useQuery({
    queryKey: keys.playbooks,
    queryFn: ({ signal }) => allPages(query => api.getPlaybooks(query, { signal })),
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
