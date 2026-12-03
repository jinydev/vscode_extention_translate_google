const test = require('node:test');
const assert = require('node:assert/strict');
const { loadModule } = require('./helper');

const { GoogleFreeProvider, parseGoogleSingleResponse } = loadModule('core/googleFreeProvider');
const { TranslatorService } = loadModule('core/translatorService');

test('parseGoogleSingleResponse parses multi-segment translation, detected source, pronunciation, and dictionary', () => {
  const samplePayload = [
    [
      ['안녕하세요. ', 'Hello. ', null, null, 10],
      ['반갑습니다.', 'Nice to meet you.', null, null, 10],
      [null, null, 'annyeonghaseyo. bangapseumnida.']
    ],
    [
      ['interjection', ['안녕', '여보세요']]
    ],
    'en'
  ];

  const parsed = parseGoogleSingleResponse(samplePayload, 'auto');
  assert.equal(parsed.text, '안녕하세요. 반갑습니다.');
  assert.equal(parsed.detectedSource, 'en');
  assert.equal(parsed.pronunciation, 'annyeonghaseyo. bangapseumnida.');
  assert.deepEqual(parsed.dictionary, [{ pos: 'interjection', terms: ['안녕', '여보세요'] }]);
});

test('GoogleFreeProvider uses GET for short text and switches to POST for long text', async () => {
  const calls = [];
  const mockFetcher = async (url, method, body, headers) => {
    calls.push({ url, method, body, headers });
    return {
      statusCode: 200,
      headers: {},
      body: JSON.stringify([[['번역됨', 'original']], null, 'en'])
    };
  };

  const provider = new GoogleFreeProvider({ fetcher: mockFetcher, maxRetries: 1, baseRetryDelayMs: 1 });

  await provider.translate({ text: 'Hello world', source: 'en', target: 'ko', client: 'gtx' });
  assert.equal(calls[0].method, 'GET');
  assert.ok(calls[0].url.includes('client=gtx'));
  assert.ok(calls[0].url.includes('sl=en'));
  assert.ok(calls[0].url.includes('tl=ko'));
  assert.ok(calls[0].url.includes('dt=t'));
  assert.ok(calls[0].url.includes('q=Hello+world') || calls[0].url.includes('q=Hello%20world'));

  const longText = 'This is a long sentence for POST testing. '.repeat(40);
  await provider.translate({ text: longText, source: 'en', target: 'ko', client: 'webapp' });
  assert.equal(calls[1].method, 'POST');
  assert.ok(calls[1].url.includes('client=webapp'));
  assert.match(calls[1].url, /tk=\d+\.\d+/, 'webapp mode must include tk token');
  assert.ok(calls[1].body.startsWith('q='), 'POST body must carry form-encoded q');
});

test('GoogleFreeProvider retries on HTTP 429 and falls back from gtx to webapp', async () => {
  const attemptedClients = [];
  let attempt = 0;

  const mockFetcher = async (url) => {
    attempt++;
    const u = new URL(url);
    attemptedClients.push(u.searchParams.get('client'));
    if (attempt === 1) {
      return { statusCode: 429, headers: {}, body: 'Too Many Requests' };
    }
    return {
      statusCode: 200,
      headers: {},
      body: JSON.stringify([[['성공', 'Success']], null, 'en'])
    };
  };

  const provider = new GoogleFreeProvider({
    fetcher: mockFetcher,
    maxRetries: 2,
    baseRetryDelayMs: 5
  });

  const res = await provider.translate({ text: 'Success', source: 'en', target: 'ko', client: 'gtx' });
  assert.equal(res.text, '성공');
  assert.deepEqual(attemptedClients, ['gtx', 'webapp']);
});

test('TranslatorService caches chunks, preserves leading/trailing whitespace, and respects AbortSignal', async () => {
  let networkCalls = 0;
  const fakeProvider = {
    async translate(req) {
      networkCalls++;
      return { text: `[KO:${req.text}]`, detectedSource: req.source };
    }
  };

  const service = new TranslatorService({ freeProvider: fakeProvider });
  const cfg = {
    sourceLanguage: 'en',
    targetLanguage: 'ko',
    client: 'gtx',
    baseUrl: 'https://translate.googleapis.com/translate_a/single',
    chunkSize: 3000,
    requestDelayMs: 0,
    enableCache: true
  };

  const r1 = await service.translateText('  Hello world  ', cfg);
  assert.equal(r1.text, '  [KO:Hello world]  ');
  assert.equal(networkCalls, 1);

  // Second identical call should hit cache (0 additional network calls)
  const r2 = await service.translateText('  Hello world  ', cfg);
  assert.equal(r2.text, '  [KO:Hello world]  ');
  assert.equal(networkCalls, 1);

  // Pre-aborted signal should throw immediately
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () => service.translateText('Uncached text', cfg, { signal: controller.signal }),
    /cancelled/i
  );
});
