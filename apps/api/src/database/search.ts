/** Turns typed text into a "contains" pattern, treating % and _ as ordinary characters. */
export const containing = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;
