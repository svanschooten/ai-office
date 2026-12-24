import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

const detail = ref<unknown>();
vi.mock('@/api/settings', () => ({ usePositionDetail: () => ({ data: detail, error: ref(null) }) }));
vi.mock('@/api/queries', () => ({ useSnapshot: () => ({ data: ref(undefined) }) }));
vi.mock('@/api/client', () => ({ api: {} }));
vi.mock('@/lib/action', () => ({ useAction: () => ({ busy: ref(false), error: ref(null), run: vi.fn() }) }));

const { default: PositionEditor } = await import('@/components/settings/PositionEditor.vue');
const { setSandbox } = await import('@/lib/position-yaml');

const YAML = `# Mine
id: online   # keep
name: Online
system_prompt: |
  Look things up.
`;

const position = (yaml: string) => ({
  position: { name: 'Online', level: 'user', version: 'abcdefgh', file: 'f', warnings: [], yaml },
});

describe('PositionEditor', () => {
  it('edits the sandbox in the text, and follows the text', async () => {
    detail.value = position(YAML);
    const view = mount(PositionEditor, { props: { id: 'online' } });
    await flushPromises();
    const source = view.get('textarea[aria-label="Template YAML"]');
    const text = () => (source.element as HTMLTextAreaElement).value;
    const network = view.get('#sandbox-network');
    const image = view.get('#sandbox-image');
    expect(view.text()).not.toContain('This position opens the network');

    await network.setValue('egress');
    await image.setValue('python:3.13-slim');
    expect(text()).toBe(`${YAML}execution:\n  network: egress\n  image: python:3.13-slim\n`);
    expect(view.text()).toContain('This position opens the network');

    await network.setValue('');
    await image.setValue('');
    expect(text()).toBe(YAML);
    await view.get('#sandbox-browser-image').setValue('browser:1');
    expect(text()).toBe(`${YAML}execution:\n  browser_image: browser:1\n`);

    await source.setValue(`${YAML}execution:\n  image: node:22\n  network: none\n`);
    expect((network.element as HTMLSelectElement).value).toBe('none');
    expect((image.element as HTMLInputElement).value).toBe('node:22');

    await source.setValue('id: [');
    expect(view.get('fieldset').attributes('disabled')).toBeDefined();
  });
});

describe('setSandbox', () => {
  const block = `a: 1  # one
execution:   # mine
    # why
    image: node:22   # pinned
limits: {}
`;

  it('changes only the lines concerned', () => {
    expect(setSandbox(block, 'image', 'node:24')).toBe(block.replace('node:22', 'node:24'));
    expect(setSandbox(block, 'network', 'egress')).toBe(
      block.replace('# pinned\n', '# pinned\n    network: egress\n')
    );
    expect(setSandbox(block, 'image', '')).toBe(`a: 1  # one
# mine
    # why
    # pinned
limits: {}
`);
    expect(setSandbox(block, 'network', '')).toBe(block);
  });

  it('writes a layout it can not edit anew', () => {
    const flow = 'a: 1 # one\nexecution: { image: x }\n';
    const result = setSandbox(flow, 'network', 'none');
    expect(result).toContain('network: none');
    expect(result).toContain('image: x');
    expect(result).toContain('# one');
  });
});
