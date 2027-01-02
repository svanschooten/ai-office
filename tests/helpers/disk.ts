/**
 * Whether a text is the warning that a project's disk ignores capitals, which
 * the office gives on each Mac. For tests that are about other messages.
 */
export const aboutTheDisk = (text: string): boolean =>
  /less protected than others|is case-insensitive/.test(text);
