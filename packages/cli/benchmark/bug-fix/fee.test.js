const test = require('node:test');
const assert = require('node:assert');
const { fee } = require('./fee.js');

test('a short stay is free', () => {
  assert.strictEqual(fee(10), 0);
});

test('half an hour costs an hour', () => {
  assert.strictEqual(fee(30), 250);
});

test('a started hour counts as a whole one', () => {
  assert.strictEqual(fee(61), 500);
});

test('a day has a maximum', () => {
  assert.strictEqual(fee(10 * 60), 1500);
});

test('two days cost twice the maximum', () => {
  assert.strictEqual(fee(48 * 60), 3000);
});
