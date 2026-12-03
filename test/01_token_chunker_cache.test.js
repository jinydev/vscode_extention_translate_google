const test = require('node:test');
const assert = require('node:assert/strict');
const { loadModule } = require('./helper');

const { GoogleTokenGenerator } = loadModule('core/tokenGenerator');
const { splitTextIntoChunks } = loadModule('core/textChunker');
const { TranslationCache } = loadModule('core/translationCache');
const { formatLangPair, resolveReversePair } = loadModule('constants');

test('GoogleTokenGenerator produces deterministic stichoza-format tk token (number.number)', () => {
  const gen = new GoogleTokenGenerator();
  const tk1 = gen.generateToken('en', 'ko', 'Hello world');
  const tk2 = gen.generateToken('en', 'ko', 'Hello world');
  const tkUnicode = gen.generateToken('ko', 'en', '안녕하세요 반갑습니다 🚀');

  assert.match(tk1, /^\d+\.\d+$/, `Expected numeric.numeric tk format, got: ${tk1}`);
  assert.equal(tk1, tk2, 'Same input within the same hour must yield identical tk');
  assert.match(tkUnicode, /^\d+\.\d+$/, `Expected valid tk for UTF-8/surrogate pair text, got: ${tkUnicode}`);
  assert.notEqual(tk1, tkUnicode);
});

test('splitTextIntoChunks keeps short text intact', () => {
  const text = 'Short sentence.';
  assert.deepEqual(splitTextIntoChunks(text, 3000), [text]);
});

test('splitTextIntoChunks splits on paragraph, line, and sentence boundaries while preserving exact text', () => {
  const para1 = 'First paragraph sentence one. First paragraph sentence two.';
  const para2 = 'Second paragraph with details.\nSecond line inside paragraph two.';
  const para3 = 'Third paragraph final thoughts.';
  const full = `${para1}\n\n${para2}\n\n${para3}`;

  const chunks = splitTextIntoChunks(full, 70);
  assert.ok(chunks.length >= 3, `Expected >= 3 chunks, got ${chunks.length}`);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 70, `Chunk exceeded max size: ${chunk.length}`);
  }
  assert.equal(chunks.join(''), full, 'Rejoined chunks must match original text character-for-character');
});

test('splitTextIntoChunks handles single oversized token without infinite loop', () => {
  const huge = 'a'.repeat(250);
  const chunks = splitTextIntoChunks(huge, 100);
  assert.equal(chunks.length, 3);
  assert.equal(chunks.join(''), huge);
});

test('TranslationCache caches hits, distinguishes language pairs, and evicts oldest entry (LRU)', () => {
  const cache = new TranslationCache(2);
  cache.set('en', 'ko', 'Hello', { text: '안녕하세요', detectedSource: 'en' });
  cache.set('en', 'ko', 'World', { text: '세계', detectedSource: 'en' });

  // Hit on 'Hello' refreshes its recency
  const hit = cache.get('en', 'ko', 'Hello');
  assert.ok(hit);
  assert.equal(hit.text, '안녕하세요');
  assert.equal(hit.fromCache, true);

  // Different target language must miss
  assert.equal(cache.get('en', 'ja', 'Hello'), undefined);

  // Inserting 3rd entry should evict 'World' (least recently used), keeping 'Hello'
  cache.set('en', 'ko', 'Code', { text: '코드', detectedSource: 'en' });
  assert.equal(cache.size, 2);
  assert.equal(cache.get('en', 'ko', 'World'), undefined);
  assert.equal(cache.get('en', 'ko', 'Hello')?.text, '안녕하세요');
  assert.equal(cache.get('en', 'ko', 'Code')?.text, '코드');

  cache.clear();
  assert.equal(cache.size, 0);
});

test('Language helpers format pairs and resolve reverse directions cleanly', () => {
  assert.equal(formatLangPair('en', 'ko'), 'EN → KO');
  assert.equal(formatLangPair('auto', 'ko'), 'AUTO → KO');
  assert.deepEqual(resolveReversePair('en', 'ko'), { source: 'ko', target: 'en' });
  assert.deepEqual(resolveReversePair('auto', 'ko'), { source: 'ko', target: 'en' });
  assert.deepEqual(resolveReversePair('auto', 'en'), { source: 'en', target: 'ko' });
});
