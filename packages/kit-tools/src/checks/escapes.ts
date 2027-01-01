/**
 * Whether a source may spell a word by character code (`\u0070rocess`, `'\x6eode:fs'`) or across
 * lines. Each scanner here skips, before parsing, a file whose text holds none of the words its
 * rules look for. A word spelled this way is hidden from that search and not from the parser, so
 * such a file is always parsed.
 */
export const hidesWords = (text: string): boolean => /\\(?:u|x|\r?\n)/.test(text)
