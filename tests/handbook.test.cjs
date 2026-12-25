const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const test = require('node:test');

const page = readFileSync(join(__dirname, '..', 'docs', 'index.html'), 'utf8');

function handbookSection(id) {
  const match = page.match(new RegExp(`<section id="${id}"[^>]*aria-labelledby="${id}-title"[^>]*>([\\s\\S]*?)</section>`));
  assert.ok(match, `Missing labelled #${id} section`);
  assert.match(match[1], new RegExp(`<h2 id="${id}-title">[^<]+</h2>`));
  return match[1];
}

test('handbook navigation points to unique section targets in reading order', () => {
  const nav = page.match(/<nav\b[^>]*>([\s\S]*?)<\/nav>/)[1];
  const targets = [...nav.matchAll(/href="#([^"]+)"/g)].map(([, id]) => id);
  assert.deepEqual(targets.filter(id => ['building', 'tour', 'workflow', 'team', 'controls'].includes(id)),
    ['building', 'tour', 'workflow', 'team', 'controls']);
  for (const id of targets) assert.equal(page.split(`id="${id}"`).length - 1, 1, id);
});

test('the ordered workflow makes team and plan approvals distinct decisions before work', () => {
  const workflow = handbookSection('workflow');
  const list = workflow.match(/<ol\b[^>]*>([\s\S]*?)<\/ol>/);
  assert.ok(list);
  const steps = [...list[1].matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].map(([, step]) => step);
  assert.equal(steps.length, 5);
  assert.match(steps[0], /Describe your project/);
  assert.match(steps[1], /Your decision 1: approve the team/);
  assert.match(steps[2], /Review the plan/);
  assert.match(steps[3], /Your decision 2: approve the plan/);
  assert.match(steps[3], /send it back for changes/);
  assert.match(steps[4], /result in your project folder/);
});

test('team and controls explain roles, custom positions, and safeguards with limits', () => {
  const team = handbookSection('team');
  for (const term of ['project manager', 'writer', 'coder', 'proofreader', 'write your own positions']) {
    assert.ok(team.includes(term), term);
  }
  const controls = handbookSection('controls');
  for (const heading of ['Approvals', 'Sandbox', 'Budgets', 'Checks']) {
    assert.match(controls, new RegExp(`<h3>${heading}</h3>`));
  }
  for (const term of ['without network access by default', 'pauses if it uses up its budget', 'failed check sends the task back', 'case-sensitive drive', 'model backend you choose']) {
    assert.ok(controls.includes(term), term);
  }
});
