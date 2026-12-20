/**
 * Splits text into chunks of at most `maxChars` UTF-16 code units without
 * cutting a surrogate pair in half. With `maxChars === 1`, an astral character
 * is emitted as a single 2-unit chunk so it stays well formed.
 */
export function chunkText(text: string, maxChars: number): string[] {
  if (!Number.isInteger(maxChars) || maxChars < 1) {
    throw new Error(`maxChars must be a positive integer, got ${maxChars}`);
  }
  if (!text) return [];
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + maxChars, text.length);
    if (end < text.length) {
      const code = text.charCodeAt(end - 1);
      const next = text.charCodeAt(end);
      const highSurrogate = code >= 0xd800 && code <= 0xdbff;
      const lowSurrogate = next >= 0xdc00 && next <= 0xdfff;
      if (highSurrogate && lowSurrogate) {
        if (end - start > 1) {
          end -= 1;
        } else {
          end += 1;
        }
      }
    }
    chunks.push(text.slice(start, end));
    start = end;
  }
  return chunks;
}
