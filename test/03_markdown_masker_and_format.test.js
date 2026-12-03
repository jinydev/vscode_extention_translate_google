const test = require('node:test');
const assert = require('node:assert/strict');
const { loadModule } = require('./helper');

const {
  maskMarkdown,
  formatInsertedTranslation,
  splitDocumentIntoBilingualBlocks
} = loadModule('parsers/markdownMasker');

test('maskMarkdown protects code blocks, inline code, KaTeX math, links, HTML, and GitHub alerts', () => {
  const input = [
    '---',
    'title: Test',
    '---',
    '',
    'Run `npm run build` and check $E = mc^2$ or [VS Code](https://code.visualstudio.com).',
    '',
    '> [!NOTE]',
    '> Visit https://example.com/docs and see <strong>bold</strong>.',
    '',
    '```ts',
    'const x = 42;',
    '```',
    '',
    '$$',
    '\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}',
    '$$'
  ].join('\n');

  const { masked, restore } = maskMarkdown(input);

  // Verify sensitive fragments were masked out
  assert.ok(!masked.includes('npm run build'));
  assert.ok(!masked.includes('E = mc^2'));
  assert.ok(!masked.includes('https://code.visualstudio.com'));
  assert.ok(!masked.includes('[!NOTE]'));
  assert.ok(!masked.includes('const x = 42;'));
  assert.ok(!masked.includes('<strong>'));
  // Link label text remains translatable
  assert.ok(masked.includes('[VS Code]'));

  // Simulate Google Translate lowercasing/adding whitespace around sentinel tokens
  const noisyTranslated = masked
    .replace('Run ', '실행하세요 ')
    .replace('[VS Code]', '[VS 코드]')
    .replace(/ZXQ(\d+)ZXQ/g, (_, idx) => `zxq ${idx} zxq`);

  const restored = restore(noisyTranslated);
  assert.ok(restored.includes('---\ntitle: Test\n---'));
  assert.ok(restored.includes('실행하세요 `npm run build`'));
  assert.ok(restored.includes('$E = mc^2$'));
  assert.ok(restored.includes('[VS 코드](https://code.visualstudio.com)'));
  assert.ok(restored.includes('> [!NOTE]'));
  assert.ok(restored.includes('https://example.com/docs'));
  assert.ok(restored.includes('<strong>bold</strong>'));
  assert.ok(restored.includes('```ts\nconst x = 42;\n```'));
  assert.ok(restored.includes('\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}'));
});

test('formatInsertedTranslation formats next line, blank line, prefix, and single-line indentation', () => {
  // Default next-line insertion
  assert.equal(
    formatInsertedTranslation('Hello world.', '안녕하세요.', { eol: '\n' }),
    '\n안녕하세요.'
  );

  // Blank line option
  assert.equal(
    formatInsertedTranslation('Hello world.', '안녕하세요.', { eol: '\n', insertBlankLine: true }),
    '\n\n안녕하세요.'
  );

  // Blockquote prefix option across multi-line block
  assert.equal(
    formatInsertedTranslation('Line 1\nLine 2', '첫 줄\n둘째 줄', {
      eol: '\n',
      insertPrefix: '> '
    }),
    '\n> 첫 줄\n> 둘째 줄'
  );

  // Preserves single-line indentation if translator stripped leading spaces
  assert.equal(
    formatInsertedTranslation('    Indented text.', '들여쓰기된 텍스트.', { eol: '\n' }),
    '\n    들여쓰기된 텍스트.'
  );

  // Respects CRLF
  assert.equal(
    formatInsertedTranslation('Hello', '안녕', { eol: '\r\n', insertBlankLine: true }),
    '\r\n\r\n안녕'
  );
});

test('splitDocumentIntoBilingualBlocks separates translatable prose from preserved code/frontmatter', () => {
  const md = [
    '---',
    'title: Demo',
    '---',
    '',
    '# Heading One',
    '',
    'First paragraph line 1.',
    'First paragraph line 2.',
    '',
    '```js',
    'console.log(1);',
    '```',
    '',
    'Final paragraph.'
  ].join('\n');

  const blocks = splitDocumentIntoBilingualBlocks(md);
  const summary = blocks.map((b) => [b.type, b.content.split('\n')[0]]);

  assert.deepEqual(summary, [
    ['preserved', '---'],
    ['preserved', ''],
    ['translatable', '# Heading One'],
    ['preserved', ''],
    ['translatable', 'First paragraph line 1.'],
    ['preserved', ''],
    ['preserved', '```js'],
    ['preserved', ''],
    ['translatable', 'Final paragraph.']
  ]);
});
