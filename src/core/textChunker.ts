/**
 * Split long text into chunks <= maxChunkSize while preserving paragraph (\n\n),
 * line (\n), and sentence boundaries so translations remain natural and faithful.
 */
export function splitTextIntoChunks(text: string, maxChunkSize: number = 3000): string[] {
  if (!text) return [];
  if (text.length <= maxChunkSize) return [text];

  const chunks: string[] = [];
  // Keep delimiters so exact whitespace/newlines can be reconstructed cleanly
  const paragraphs = text.split(/(\r?\n\r?\n)/);
  let current = '';

  const flush = () => {
    if (current.length > 0) {
      chunks.push(current);
      current = '';
    }
  };

  for (const part of paragraphs) {
    if (current.length + part.length <= maxChunkSize) {
      current += part;
      continue;
    }

    flush();

    if (part.length <= maxChunkSize) {
      current = part;
      continue;
    }

    // Oversized paragraph -> split by single lines
    const lines = part.split(/(\r?\n)/);
    for (const line of lines) {
      if (current.length + line.length <= maxChunkSize) {
        current += line;
        continue;
      }

      flush();

      if (line.length <= maxChunkSize) {
        current = line;
        continue;
      }

      // Oversized single line -> split by sentence boundaries
      const sentences = line.split(/(?<=[.!?。！？]\s+)/);
      for (const sentence of sentences) {
        if (current.length + sentence.length <= maxChunkSize) {
          current += sentence;
        } else {
          flush();
          if (sentence.length <= maxChunkSize) {
            current = sentence;
          } else {
            // Hard slice as last resort (e.g. giant unbroken string)
            for (let i = 0; i < sentence.length; i += maxChunkSize) {
              chunks.push(sentence.slice(i, i + maxChunkSize));
            }
          }
        }
      }
    }
  }

  flush();
  return chunks;
}
