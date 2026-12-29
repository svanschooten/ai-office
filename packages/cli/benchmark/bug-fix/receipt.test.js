const test = require('node:test');
const assert = require('node:assert');
const { receipt } = require('./receipt.js');

test('a receipt has the plate, the time and the fee', () => {
  assert.strictEqual(
    receipt('AB-123-C', '2025-03-01T10:00Z', '2025-03-01T11:30Z'),
    'AB-123-C: 90 minutes, €5.00'
  );
});
