const FREE_MINUTES = 30;
const HOUR_CENTS = 250;
const DAY_CENTS = 1500;

/** The fee for a stay of so many minutes, in cents. */
function fee(minutes) {
  if (minutes <= FREE_MINUTES) return 0;
  const hours = Math.ceil(minutes / 60);
  return Math.min(hours * HOUR_CENTS, DAY_CENTS);
}

module.exports = { fee };
