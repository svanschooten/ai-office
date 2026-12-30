/** What the Memory page works out from what is typed. Pure. */

/** The most characters a fact has. */
export const FACT_LENGTH = 300;

/** As it is written: a fact is one line. */
export const asFact = (text: string): string => text.replace(/\s+/g, ' ').trim();

export const fits = (text: string): boolean => {
  const { length } = asFact(text);
  return length > 0 && length <= FACT_LENGTH;
};
