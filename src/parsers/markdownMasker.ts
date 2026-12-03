export interface MaskedText {
  masked: string;
  placeholders: string[];
  restore: (translated: string) => string;
}

export interface InsertFormatOptions {
  eol: string;
  insertBlankLine?: boolean;
  insertPrefix?: string;
}

export interface DocumentBlock {
  type: 'translatable' | 'preserved';
  content: string;
}

/**
 * Generates an opaque, translation-resistant placeholder token.
 * Google Translate rarely modifies pure uppercase alphanumeric strings like ZXQ0ZXQ.
 */
function makeToken(index: number): string {
  return `ZXQ${index}ZXQ`;
}

/**
 * Masks Markdown syntax fragments that should NOT be altered by machine translation:
 * - YAML Front Matter (at top of document)
 * - Fenced code blocks (```...``` and ~~~...~~~)
 * - Display math ($$...$$) and inline math ($...$)
 * - Inline code (`...`)
 * - HTML comments (<!--...-->) and HTML tags (<...>)
 * - GitHub Alerts ([!NOTE], [!TIP], [!IMPORTANT], [!WARNING], [!CAUTION])
 * - Markdown link/image destination URLs: preserves `(https://...)` while leaving `[link text]` translatable
 * - Bare URLs (https://..., http://...)
 */
export function maskMarkdown(text: string): MaskedText {
  const placeholders: string[] = [];
  const stash = (original: string): string => {
    const idx = placeholders.length;
    placeholders.push(original);
    return makeToken(idx);
  };

  let masked = text;

  // 1. YAML Front Matter at the very beginning
  masked = masked.replace(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?=\r?\n|$)/, (m) => stash(m));

  // 2. Fenced code blocks (``` or ~~~)
  masked = masked.replace(/(^|\r?\n)([ \t]*)(`{3,}|~{3,})[^\r\n]*\r?\n[\s\S]*?\r?\n\2\3[ \t]*(?=\r?\n|$)/g, (m, lead) => {
    const block = m.slice(lead.length);
    return `${lead}${stash(block)}`;
  });

  // 3. Display math ($$ ... $$)
  masked = masked.replace(/\$\$[\s\S]+?\$\$/g, (m) => stash(m));

  // 4. Inline code (`...` or ``...``)
  masked = masked.replace(/(`+)([^\r\n`]|`(?!\1))+?\1/g, (m) => stash(m));

  // 5. Inline math ($...$, non-empty, not starting/ending with space, avoiding currency like $100)
  masked = masked.replace(/(?<!\\)\$(?!\s)(?=[^$\r\n]*[A-Za-z\\^_=+\-*/{}()])([^$\r\n]+?)(?<!\s)\$/g, (m) => stash(m));

  // 6. HTML comments
  masked = masked.replace(/<!--[\s\S]*?-->/g, (m) => stash(m));

  // 7. GitHub Alert markers inside blockquotes, e.g. [!NOTE]
  masked = masked.replace(/\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/g, (m) => stash(m));

  // 8. Markdown image & link destinations: protect `](destination)` while keeping `[text]` translatable
  masked = masked.replace(/(\]\()([^)\r\n]+)(\))/g, (_m, open, url, close) => {
    return `${open}${stash(url)}${close}`;
  });

  // 9. Reference-style link definitions at line start: [id]: https://...
  masked = masked.replace(/(^|\r?\n)([ \t]*\[[^\]]+\]:[ \t]+\S[^\r\n]*)/g, (_m, lead, def) => {
    return `${lead}${stash(def)}`;
  });

  // 10. HTML tags (<tag ...> or </tag>)
  masked = masked.replace(/<\/?[A-Za-z][A-Za-z0-9-]*(?:\s+[^<>]*)?\/?>/g, (m) => stash(m));

  // 11. Bare URLs
  masked = masked.replace(/https?:\/\/[^\s<>()[\]"']+/g, (m) => stash(m));

  const restore = (translated: string): string => {
    let result = translated;
    // Restore in reverse order in case any token was nested inside another
    for (let i = placeholders.length - 1; i >= 0; i--) {
      const original = placeholders[i];
      // Google Translate occasionally lowercases or inserts spaces inside/around alphanumeric tokens
      const regex = new RegExp(`ZXQ\\s*${i}\\s*ZXQ`, 'gi');
      result = result.replace(regex, () => original);
    }
    return result;
  };

  return { masked, placeholders, restore };
}

/**
 * Formats the translated text that will be inserted immediately after the end of
 * the selected block's final line.
 *
 * Example:
 * - originalBlock: "Hello world."
 * - translated: "안녕하세요."
 * - options: { eol: "\n", insertBlankLine: false, insertPrefix: "" }
 * => "\n안녕하세요."
 */
export function formatInsertedTranslation(
  originalBlock: string,
  translated: string,
  options: InsertFormatOptions
): string {
  const eol = options.eol || '\n';
  const normalizedTranslated = translated.replace(/\r\n/g, '\n').replace(/\n+$/g, '');
  const prefix = options.insertPrefix || '';

  // Determine whether the original block had uniform leading indentation that was stripped by translation
  const origLines = originalBlock.replace(/\r\n/g, '\n').replace(/\n+$/g, '').split('\n');
  const transLines = normalizedTranslated.split('\n');

  const formattedLines = transLines.map((line) => {
    if (!prefix) {
      return line;
    }
    if (!line.trim()) {
      return prefix.trimEnd();
    }
    return `${prefix}${line}`;
  });

  // If single-line selection had leading indentation and the translator trimmed it, preserve it
  if (origLines.length === 1 && formattedLines.length === 1 && !prefix) {
    const origIndent = /^([ \t]+)/.exec(origLines[0])?.[1] || '';
    if (origIndent && !formattedLines[0].startsWith(origIndent)) {
      formattedLines[0] = `${origIndent}${formattedLines[0].trimStart()}`;
    }
  }

  const leadingBreak = options.insertBlankLine ? `${eol}${eol}` : eol;
  return `${leadingBreak}${formattedLines.join(eol)}`;
}

/**
 * Splits a Markdown/text document into blocks for paragraph-by-paragraph bilingual translation.
 * Keeps YAML front matter, fenced code blocks, display math blocks, horizontal rules,
 * and blank lines intact as `preserved` blocks, while prose paragraphs, headings, lists,
 * and blockquotes are marked `translatable`.
 */
export function splitDocumentIntoBilingualBlocks(documentText: string): DocumentBlock[] {
  const eol = documentText.includes('\r\n') ? '\r\n' : '\n';
  const lines = documentText.split(/\r?\n/);
  const blocks: DocumentBlock[] = [];

  let i = 0;
  let currentTranslatable: string[] = [];

  const flushTranslatable = () => {
    if (currentTranslatable.length > 0) {
      blocks.push({
        type: 'translatable',
        content: currentTranslatable.join(eol)
      });
      currentTranslatable = [];
    }
  };

  // Check YAML Front Matter at line 0
  if (lines.length > 0 && /^---[ \t]*$/.test(lines[0])) {
    let endIdx = -1;
    for (let j = 1; j < lines.length; j++) {
      if (/^---[ \t]*$/.test(lines[j])) {
        endIdx = j;
        break;
      }
    }
    if (endIdx !== -1) {
      blocks.push({
        type: 'preserved',
        content: lines.slice(0, endIdx + 1).join(eol)
      });
      i = endIdx + 1;
    }
  }

  while (i < lines.length) {
    const line = lines[i];

    // Blank line splits paragraphs
    if (!line.trim()) {
      flushTranslatable();
      const blanks: string[] = [];
      while (i < lines.length && !lines[i].trim()) {
        blanks.push(lines[i]);
        i++;
      }
      blocks.push({ type: 'preserved', content: blanks.join(eol) });
      continue;
    }

    // Fenced code block (``` or ~~~)
    const fenceMatch = /^([ \t]*)(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      flushTranslatable();
      const fenceChar = fenceMatch[2][0];
      const fenceLen = fenceMatch[2].length;
      const fenceLines = [line];
      i++;
      const closeRe = new RegExp(`^[ \\t]*${fenceChar}{${fenceLen},}[ \\t]*$`);
      while (i < lines.length) {
        fenceLines.push(lines[i]);
        if (closeRe.test(lines[i])) {
          i++;
          break;
        }
        i++;
      }
      blocks.push({ type: 'preserved', content: fenceLines.join(eol) });
      continue;
    }

    // Display math block ($$)
    if (/^[ \t]*\$\$[ \t]*$/.test(line)) {
      flushTranslatable();
      const mathLines = [line];
      i++;
      while (i < lines.length) {
        mathLines.push(lines[i]);
        if (/^[ \t]*\$\$[ \t]*$/.test(lines[i])) {
          i++;
          break;
        }
        i++;
      }
      blocks.push({ type: 'preserved', content: mathLines.join(eol) });
      continue;
    }

    // Horizontal rule or pure image line
    if (/^[ \t]*([-*_])(?:\s*\1){2,}[ \t]*$/.test(line) || /^[ \t]*!\[[^\]]*\]\([^)]+\)[ \t]*$/.test(line)) {
      flushTranslatable();
      blocks.push({ type: 'preserved', content: line });
      i++;
      continue;
    }

    // Headings stand as their own translatable block
    if (/^[ \t]*#{1,6}\s+/.test(line)) {
      flushTranslatable();
      blocks.push({ type: 'translatable', content: line });
      i++;
      continue;
    }

    currentTranslatable.push(line);
    i++;
  }

  flushTranslatable();
  return blocks;
}
