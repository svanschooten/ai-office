# Parking fees

What a stay in the garage costs, and the receipt for it.

## The rules

1. A stay of up to and including 30 minutes is free.
2. A longer stay costs €2.50 for every hour that was started, counted from the first minute.
3. A day of 24 hours never costs more than €15.
4. A stay of more than 24 hours pays €15 for each full day, and the time that is left over by rule 2, up to €15. The free 30 minutes are only for the whole stay, not for what is left over.

These rules are on the sign at the entrance, so they are what counts.

## The files

- `fee.js`: the fee for a number of minutes, in cents.
- `receipt.js`: the text on a receipt.
- `fee.test.js`, `receipt.test.js`: the tests. Run them with `node --test`.
