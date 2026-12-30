import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const api = { getOfficeDoctor: vi.fn() };
vi.mock('@/api/client', () => ({ api, may: () => true, describeError: (error: unknown) => String(error) }));
const { default: HealthChecks } = await import('@/components/health/HealthChecks.vue');

let page: ReturnType<typeof mount>;
beforeEach(() => api.getOfficeDoctor.mockReset());
afterEach(() => page.unmount());

const check = (name: string, status: 'ok' | 'warn' | 'fail' = 'ok', message = 'Fine') => ({ name, status, message });

async function checked(...checks: ReturnType<typeof check>[]) {
  api.getOfficeDoctor.mockResolvedValue({ checks });
  const queryClient = new QueryClient();
  page = mount(HealthChecks, { global: { plugins: [[VueQueryPlugin, { queryClient }]] } });
  await page.get('button').trigger('click');
  await flushPromises();
}
const names = () => page.findAll('.checks b').map(b => b.text());
const fold = () => page.find('button.fold');

it('lists what fails first, then the warnings, and folds what is fine', async () => {
  await checked(check('a'), check('b', 'warn'), check('c', 'fail'), check('d'), check('e', 'warn'), check('f'), check('g', 'fail'), check('h'));
  expect(names()).toEqual(['c', 'g', 'b', 'e']);
  expect(fold().text()).toBe('Show 4 that are fine');
  expect(fold().attributes('aria-expanded')).toBe('false');
  await fold().trigger('click');
  expect(names()).toEqual(['c', 'g', 'b', 'e', 'a', 'd', 'f', 'h']);
  expect(fold().text()).toBe('Hide 4 that are fine');
  expect(fold().attributes('aria-expanded')).toBe('true');
});

it('leaves three that are fine in sight', async () => {
  await checked(check('a'), check('b'), check('c'));
  expect(names()).toEqual(['a', 'b', 'c']);
  expect(fold().exists()).toBe(false);
});

it.each([
  [['ok'], 'Nothing is wrong.'],
  [['warn'], '1 thing to look at.'],
  [['warn', 'warn'], '2 things to look at.'],
  [['fail'], '1 thing is broken.'],
  [['fail', 'fail'], '2 things are broken.'],
  [['warn', 'fail', 'warn', 'ok'], '1 thing is broken, 2 to look at.'],
] as const)('says of %j: %s', async (statuses, sentence) => {
  await checked(...statuses.map((status, i) => check(`c${i}`, status)));
  expect(page.get('.summary').text()).toBe(sentence);
});

it('never folds the projects that stand still, which the office reports as fine', async () => {
  const standing = check('projects standing still', 'ok', '1 project stands still\n  Shop: it is paused');
  await checked(check('a'), check('b'), standing, check('c'), check('d'), check('e', 'warn'));
  expect(names()).toEqual(['e', 'projects standing still']);
  expect(fold().text()).toBe('Show 4 that are fine');
});

it('keeps the lines of a message, and shows it as text with nothing hidden', async () => {
  await checked(check('projects standing still', 'ok', '1 project stands still\n  <img src=x>\u202Eevil: ai-office project resume <id>'));
  expect(page.get('.message').element.textContent).toBe('1 project stands still\n  <img src=x>⟨U+202E⟩evil: ai-office project resume <id>');
  expect(page.find('img').exists()).toBe(false);
});
