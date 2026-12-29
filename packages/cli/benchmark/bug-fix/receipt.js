const { fee } = require('./fee.js');

/** `€2.50` for 250 cents. */
function euros(cents) {
  return `€${(cents / 100).toFixed(2)}`;
}

/** The receipt for a stay between two times, such as `2025-03-01T10:00Z`. */
function receipt(plate, from, to) {
  const minutes = Math.ceil((Date.parse(to) - Date.parse(from)) / 60_000);
  return `${plate}: ${minutes} minutes, ${euros(fee(minutes))}`;
}

module.exports = { receipt };
