import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { previewMessage } from '@/lib/message-preview';

const template = ref({
  template: {
    id: 'status_report',
    level: 'builtin',
    file: 'f',
    fields: ['status', 'risks'],
    required: ['status'],
    context: ['projectName'],
    source: 'Status: {{status}}\n\n{{risks}}{{^risks}}None{{/risks}}',
    builtin: '',
  },
});
vi.mock('@/api/settings', () => ({ useMessageTemplate: () => ({ data: template, error: ref(null) }) }));
vi.mock('@/api/client', () => ({ api: {} }));
vi.mock('@/lib/action', () => ({ useAction: () => ({ busy: ref(false), error: ref(null), run: vi.fn() }) }));
const { default: Editor } = await import('@/components/settings/MessageTemplateEditor.vue');

describe('MessageTemplateEditor', () => {
  it('inserts a field where you type, and shows how the message reads', async () => {
    const view = mount(Editor, { props: { id: 'status_report' }, attachTo: document.body });
    await flushPromises();
    const area = view.get<HTMLTextAreaElement>('textarea').element;
    area.setSelectionRange(0, 7);
    await view.findAll('button').find(b => b.text() === 'projectName')!.trigger('click');
    await flushPromises();
    expect(area.value).toMatch(/^\{\{projectName\}\} \{\{status\}\}\n/);
    expect(area.selectionStart).toBe('{{projectName}}'.length);

    await view.findAll('button').find(b => b.text() === 'Show a preview')!.trigger('click');
    expect(view.get('.preview').text()).toContain('‹projectName› ‹status›');
    expect(view.get('.preview').text()).toContain('‹risks›');
    await view.get('input[type=checkbox]').setValue(true);
    expect(view.get('.preview').text()).toContain('None');
    view.unmount();
  });
});

describe('previewMessage', () => {
  it('leaves out the front matter and shows a list once', () => {
    const source = '---\nfields: [a]\n---\n{{a}} & co\n{{#members}}\n- {{name}}\n{{/members}}\n';
    expect(previewMessage(source)).toEqual({ markdown: '‹a› & co\n- ‹name›\n' });
  });
  it('says what is wrong with one that can not be read', () => {
    expect(previewMessage('{{#a}}')).toHaveProperty('error');
  });
});
