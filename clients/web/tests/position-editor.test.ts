import { ApiRequestError } from '@svanschooten/ai-office-contract';
import { flushPromises, mount } from '@vue/test-utils';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

const query = (data: unknown) => ({ data: ref(data), error: ref(null), isLoading: ref(false) });
const detail = ref<unknown>();
const spec = JSON.parse(
  readFileSync(join(__dirname, '../../../packages/contract/openapi.json'), 'utf8')
) as { components: { schemas: Record<string, object> } };
const schema = ref<unknown>();
vi.mock('@/api/settings', () => ({
  useCeoModel: () => ({ data: { value: undefined } }),
  useSettings: () => ({ data: { value: undefined } }),
  usePositionDetail: () => ({ data: detail, error: ref(null), isLoading: ref(false) }),
  useSettingsSchema: () => ({ data: schema, error: ref(null), isLoading: ref(false) }),
  useBackends: () => query([{ id: 'claude' }, { id: 'lmstudio' }]),
  useModels: () => query([{ id: 'opus', name: 'opus' }]),
  usePlaybooks: () =>
    query([
      { id: 'write-tests', when: 'Before you write tests' },
      { id: 'small-commits', when: 'Before you commit' },
    ]),
}));
vi.mock('@/api/queries', () => ({ useSnapshot: () => ({ data: ref(undefined) }) }));
const putPositionsById = vi.fn();
const deletePositionsByIdOwnNetwork = vi.fn().mockResolvedValue({});
vi.mock('@/api/client', () => ({
  api: { putPositionsById, deletePositionsByIdOwnNetwork },
  describeError: (e: unknown) => (e as Error).message,
}));
vi.mock('@tanstack/vue-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));

const { forgetDrafts } = await import('@/lib/drafts');
const { default: PositionEditor } = await import('@/components/settings/PositionEditor.vue');

const YAML = `# Mine
id: online   # keep
name: Online
system_prompt: |
  Look things up.
tools:
  allowed: [web_search, old_tool]
`;

const position = (yaml: string, config: object = {}) => ({
  position: { name: 'Online', level: 'user', version: 'abcdefgh', file: 'f', warnings: [], yaml, config },
});

async function open(yaml = YAML) {
  detail.value = position(yaml);
  const view = mount(PositionEditor, { props: { id: 'online' } });
  await flushPromises();
  const button = (text: string) => view.findAll('button').find(b => b.text().startsWith(text))!;
  const source = () => view.get<HTMLTextAreaElement>('textarea[aria-label="Template YAML"]');
  /** The text as it stands, looked up in the YAML. */
  const text = async () => {
    await button('YAML').trigger('click');
    const value = source().element.value;
    await button('Form').trigger('click');
    return value;
  };
  const field = (path: string) => view.get(`#setting-${path}`);
  const tick = (value: string) => view.get<HTMLInputElement>(`input[value="${value}"]`);
  return { view, button, source, text, field, tick };
}

describe('PositionEditor', () => {
  beforeEach(() => {
    forgetDrafts();
    schema.value = {
      settings: {},
      position: spec.components.schemas['PositionTemplate'],
      definitions: spec.components.schemas,
    };
    putPositionsById.mockReset().mockResolvedValue({});
  });

  it('shows a template as a form, and changes nothing by that', async () => {
    const { view, field, text, button } = await open();
    expect(field('name').element).toHaveProperty('value', 'Online');
    expect(field('system_prompt').element).toHaveProperty('value', 'Look things up.\n');
    // Its id names it
    expect(field('id').attributes('disabled')).toBeDefined();
    // Without effect, or text of its own
    expect(view.text()).not.toContain('Default brave mode');
    expect(view.text()).not.toContain('Sandbox path');
    expect(view.find('#setting-messages').exists()).toBe(false);
    expect(await text()).toBe(YAML);
    expect(button('Save').attributes('disabled')).toBeDefined();
  });

  it('picks the backend, tools and playbooks, with what each is for', async () => {
    const { view, field, tick, text } = await open();
    await field('default_backend').setValue('claude');
    await field('default_model').setValue('opus');
    await field('role').setValue('worker');
    expect(view.text()).toContain('Read a public web page');
    expect(view.text()).toContain('Before you write tests');
    // One that is gone can be taken out; those that come by themselves are named
    expect(view.text()).toContain('There is none by this name');
    expect(view.text()).toContain('Always notify_worker, respond, mark_handled');
    expect(view.find('input[value="respond"]').exists()).toBe(false);
    await tick('old_tool').setValue(false);
    await tick('read_file').setValue(true);
    await tick('write-tests').setValue(true);
    expect(await text()).toBe(
      YAML.replace('[web_search, old_tool]', '[web_search, read_file]') +
        'default_backend: claude\ndefault_model: opus\nrole: worker\nplaybooks:\n  - write-tests\n'
    );
  });

  it('keeps files without an extension in the list, and takes out an emptied one', async () => {
    const { field, text } = await open(`${YAML}workspace:\n  allowed_extensions: [.md, ""]\n`);
    const extensions = () => field('workspace-allowed_extensions');
    expect(extensions().element).toHaveProperty('value', '.md\n""');
    await extensions().setValue('.md\n""\n.ts');
    expect(await text()).toBe(`${YAML}workspace:\n  allowed_extensions: [.md, "", .ts]\n`);
    // An empty list would refuse every file
    await extensions().setValue('');
    expect(await text()).toBe(YAML);
  });

  it('adds checks as rows and takes them out', async () => {
    const { view, field, text } = await open();
    await view.findAll('button.add').find(b => b.text().includes('Checks'))!.trigger('click');
    await flushPromises();
    await field('checks-0-id').setValue('tests');
    await field('checks-0-command').setValue('npm test');
    // On unless it says otherwise
    expect(field('checks-0-required').element).toHaveProperty('checked', true);
    await field('checks-0-timeout_seconds').setValue('60');
    expect(await text()).toBe(
      `${YAML}checks:\n  - id: tests\n    command: npm test\n    timeout_seconds: 60\n`
    );
    await view.findAll('button').find(b => b.text().includes('Remove'))!.trigger('click');
    await flushPromises();
    expect(await text()).toBe(YAML);
  });

  it('edits the sandbox, warns of an open network, and follows the text', async () => {
    const { view, field, text, button, source } = await open();
    const warning = 'This position opens the internet';
    expect(view.text()).not.toContain(warning);
    await field('execution-network').setValue('egress');
    await field('execution-image').setValue('python:3.13-slim');
    expect(view.text()).toContain(warning);
    expect(await text()).toBe(`${YAML}execution:\n  network: egress\n  image: python:3.13-slim\n`);
    await button('Discard').trigger('click');
    expect(await text()).toBe(YAML);

    await button('YAML').trigger('click');
    await source().setValue(`${YAML}execution:\n  image: node:22\n  network: none\n`);
    await button('Form').trigger('click');
    expect(field('execution-network').element).toHaveProperty('value', 'none');
    expect(field('execution-image').element).toHaveProperty('value', 'node:22');

    await button('YAML').trigger('click');
    await source().setValue('id: [');
    await button('Form').trigger('click');
    expect(view.text()).toContain("can't be read as a template");
  });

  it('asks before a position reaches your own network', async () => {
    putPositionsById.mockRejectedValueOnce(
      new ApiRequestError('agree', 409, 'confirmation_required', [
        { path: 'execution.network', message: 'It can reach your router.' },
      ])
    );
    const { view, field, button } = await open();
    await field('execution-network').setValue('own_network');
    expect(view.text()).toContain('The internet and your own network');
    await button('Save').trigger('click');
    await flushPromises();
    expect(document.body.textContent).toContain('It can reach your router.');
    const agree = [...document.querySelectorAll('button')].find(b =>
      b.textContent?.includes('Agree and save')
    );
    agree!.click();
    await flushPromises();
    expect(putPositionsById.mock.lastCall?.[2]).toEqual({ confirm: 'execution.network' });
  });

  it('takes a yes for your own network back', async () => {
    const yaml = `${YAML}execution:\n  network: own_network\n`;
    const { view, button } = await open(yaml);
    expect(view.text()).not.toContain('Take back');
    detail.value = position(yaml, { execution: { network: 'own_network' } });
    await flushPromises();
    await button('Take back your yes').trigger('click');
    await flushPromises();
    expect(deletePositionsByIdOwnNetwork).toHaveBeenCalledTimes(1);
  });

  it('shows what the daemon finds wrong at its field', async () => {
    putPositionsById.mockRejectedValue(
      new ApiRequestError('invalid', 400, 'validation_error', [
        { path: 'name', message: 'Too long' },
        { path: 'tools.allowed.1', message: 'Not a tool' },
      ])
    );
    const { view, field, button } = await open();
    await field('name').setValue('Another');
    await button('Save').trigger('click');
    await flushPromises();
    expect(putPositionsById.mock.lastCall?.[1]).toEqual({ yaml: YAML.replace('Online', 'Another') });
    const wrong = view.findAll('.setting.invalid').map(s => s.get('.hint.danger').text());
    expect(wrong).toEqual(['Too long', 'Not a tool']);
  });

  it('does not save a kept edit over a file that changed meanwhile', async () => {
    const first = await open();
    await first.field('name').setValue('Mine');
    first.view.unmount();

    const other = YAML.replace('Look things up.', 'Changed elsewhere.');
    const mine = YAML.replace('Online', 'Mine');
    const { view, button, text } = await open(other);
    expect(view.text()).toContain('changed elsewhere after you began');
    expect(await text()).toBe(mine);
    expect(button('Save').attributes('disabled')).toBeDefined();
    // Yours after all
    await button('Keep mine').trigger('click');
    expect(view.text()).not.toContain('changed elsewhere after you began');
    await button('Save').trigger('click');
    await flushPromises();
    expect(putPositionsById.mock.lastCall?.[1]).toEqual({ yaml: mine });
  });

  it('discards to the file as it is now', async () => {
    const { view, field, button, text } = await open();
    await field('name').setValue('Mine');
    const other = YAML.replace('Look things up.', 'Changed elsewhere.');
    detail.value = position(other);
    await flushPromises();
    expect(view.text()).toContain('changed elsewhere after you began');
    await button('Discard').trigger('click');
    expect(await text()).toBe(other);
    expect(button('Save').attributes('disabled')).toBeDefined();
  });

  it('has nothing left to save when closed while it saved', async () => {
    let answer!: (value: unknown) => void;
    putPositionsById.mockReturnValue(new Promise(resolve => (answer = resolve)));
    const first = await open();
    await first.field('name').setValue('Mine');
    await first.button('Save').trigger('click');
    first.view.unmount();
    answer({});
    await flushPromises();

    const mine = YAML.replace('Online', 'Mine');
    const { view, button, text } = await open(mine);
    expect(await text()).toBe(mine);
    expect(button('Save').attributes('disabled')).toBeDefined();
    expect(view.text()).not.toContain('changed elsewhere after you began');
  });

  it('still has to save what was typed while it saved', async () => {
    let answer!: (value: unknown) => void;
    putPositionsById.mockReturnValue(new Promise(resolve => (answer = resolve)));
    const { field, button, text } = await open();
    await field('name').setValue('Mine');
    await button('Save').trigger('click');
    await field('name').setValue('Mine too');
    detail.value = position(YAML.replace('Online', 'Mine'));
    answer({});
    await flushPromises();
    expect(await text()).toBe(YAML.replace('Online', 'Mine too'));
    expect(button('Save').attributes('disabled')).toBeUndefined();
  });

  it('leaves the YAML with a daemon that does not describe templates', async () => {
    schema.value = { settings: {}, definitions: {} };
    const { view, text } = await open();
    expect(view.text()).toContain('Edit the YAML');
    expect(await text()).toBe(YAML);
  });
});
