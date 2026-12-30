/**
 * What a service says of itself is read by a model, so the user has to see all
 * of it: also the characters that are invisible or change the reading direction.
 * U+FE0F is left alone, as it is part of many ordinary emoji.
 */
const HIDDEN = /(?!\n|\t|\uFE0F)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;

const code = (char: string) => `⟨U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}⟩`;

/** A text of more lines, with each hidden character shown by its number. */
export const visible = (text: string) => text.replace(/\r\n/g, '\n').replace(HIDDEN, code);

/** The same for a name or an address, which has no business having two lines. */
export const visibleLine = (text: string) => visible(text).replace(/[\n\t]/g, code);
