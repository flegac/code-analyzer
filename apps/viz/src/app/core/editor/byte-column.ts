const UTF8 = new TextEncoder();

/** Offset in `line` of the character at the UTF-8 byte `column` (the server counts columns in bytes). */
export function offsetOfByteColumn(line: string, column: number): number {
  let bytes = 0;
  let offset = 0;
  for (const char of line) {
    if (bytes >= column) break;
    bytes += UTF8.encode(char).length;
    offset += char.length;
  }
  return offset;
}
