const test = require('node:test');
const assert = require('node:assert/strict');
const { loadModule } = require('./helper');

const { GoogleFreeProvider } = loadModule('core/googleFreeProvider');
const { maskMarkdown } = loadModule('parsers/markdownMasker');

const SKIP_LIVE = process.env.SKIP_LIVE_TRANSLATE_TEST === '1';

test('Live Google Translate (stichoza engine): English -> Korean with Markdown masking', { skip: SKIP_LIVE }, async () => {
  const provider = new GoogleFreeProvider();
  const sample = 'Select a sentence and press `Cmd+Option+T` to insert the Korean translation on the next line.';
  const { masked, restore } = maskMarkdown(sample);

  const result = await provider.translate({
    text: masked,
    source: 'en',
    target: 'ko',
    client: 'gtx'
  });

  const finalKorean = restore(result.text);
  assert.ok(/[가-힣]/.test(finalKorean), `Expected Korean Hangul output, got: ${finalKorean}`);
  assert.ok(finalKorean.includes('`Cmd+Option+T`'), `Inline code must be preserved, got: ${finalKorean}`);
  assert.equal(result.detectedSource, 'en');
});

test('Live Google Translate (webapp + tk token mode): Korean -> English', { skip: SKIP_LIVE }, async () => {
  const provider = new GoogleFreeProvider();
  const result = await provider.translate({
    text: '안녕하세요. 반갑습니다.',
    source: 'ko',
    target: 'en',
    client: 'webapp'
  });

  assert.ok(/[A-Za-z]/.test(result.text), `Expected English output, got: ${result.text}`);
  assert.equal(result.detectedSource, 'ko');
});
