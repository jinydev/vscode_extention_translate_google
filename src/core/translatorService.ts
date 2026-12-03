import { defaultNodeFetcher, GoogleFreeProvider, HttpFetcher } from './googleFreeProvider';
import { splitTextIntoChunks } from './textChunker';
import { TranslationCache } from './translationCache';
import { TranslateRequest, TranslateResult, TranslationProvider, TranslatorConfig } from './types';

/**
 * Optional official Google Cloud Translation API v2 provider when the user supplies an API key.
 */
export class GoogleCloudApiProvider implements TranslationProvider {
  private readonly apiKey: string;
  private readonly fetcher: HttpFetcher;

  constructor(apiKey: string, fetcher: HttpFetcher = defaultNodeFetcher) {
    this.apiKey = apiKey;
    this.fetcher = fetcher;
  }

  public async translate(request: TranslateRequest): Promise<TranslateResult> {
    const payload: Record<string, any> = {
      q: request.text,
      target: request.target,
      format: 'text'
    };
    if (request.source && request.source !== 'auto') {
      payload.source = request.source;
    }
    const body = JSON.stringify(payload);
    const url = `https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(this.apiKey)}`;
    const res = await this.fetcher(
      url,
      'POST',
      body,
      {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': String(Buffer.byteLength(body, 'utf8'))
      },
      request.signal
    );

    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw new Error(`Google Cloud Translation API HTTP ${res.statusCode}: ${res.body.slice(0, 200)}`);
    }

    const parsed = JSON.parse(res.body);
    const item = parsed?.data?.translations?.[0];
    if (!item || typeof item.translatedText !== 'string') {
      throw new Error('Unexpected Google Cloud Translation API response');
    }
    return {
      text: item.translatedText,
      detectedSource: item.detectedSourceLanguage || request.source || 'auto'
    };
  }
}

/**
 * High-level TranslatorService combining caching, smart chunking, inter-chunk throttling,
 * cancellation, and provider selection (free stichoza engine or optional official API key).
 */
export class TranslatorService {
  private readonly cache: TranslationCache;
  private readonly freeProvider: TranslationProvider;

  constructor(options?: { cache?: TranslationCache; freeProvider?: TranslationProvider }) {
    this.cache = options?.cache || new TranslationCache(500);
    this.freeProvider = options?.freeProvider || new GoogleFreeProvider();
  }

  public clearCache(): void {
    this.cache.clear();
  }

  public get cacheSize(): number {
    return this.cache.size;
  }

  public async translateText(
    text: string,
    config: TranslatorConfig,
    options?: {
      sourceOverride?: string;
      targetOverride?: string;
      signal?: AbortSignal;
      onProgress?: (completed: number, total: number) => void;
    }
  ): Promise<TranslateResult> {
    const source = options?.sourceOverride || config.sourceLanguage || 'en';
    const target = options?.targetOverride || config.targetLanguage || 'ko';

    if (!text.trim()) {
      return { text, detectedSource: source };
    }

    if (config.enableCache) {
      const cached = this.cache.get(source, target, text);
      if (cached) {
        options?.onProgress?.(1, 1);
        return cached;
      }
    }

    const provider: TranslationProvider =
      config.googleApiKey && config.googleApiKey.trim()
        ? new GoogleCloudApiProvider(config.googleApiKey.trim())
        : this.freeProvider;

    const chunks = splitTextIntoChunks(text, config.chunkSize || 3000);
    const translatedParts: string[] = [];
    let detectedSource = source;
    let firstPronunciation: string | undefined;
    let firstDictionary: TranslateResult['dictionary'];

    for (let i = 0; i < chunks.length; i++) {
      if (options?.signal?.aborted) {
        throw new Error('Translation cancelled');
      }

      const chunk = chunks[i];
      if (!chunk.trim()) {
        translatedParts.push(chunk);
        options?.onProgress?.(i + 1, chunks.length);
        continue;
      }

      // Preserve exact leading/trailing whitespace around each chunk
      const leadingWs = /^(\s*)/.exec(chunk)?.[1] || '';
      const trailingWs = /(\s*)$/.exec(chunk)?.[1] || '';
      const core = chunk.slice(leadingWs.length, chunk.length - trailingWs.length);

      let chunkRes: TranslateResult | undefined;
      if (config.enableCache) {
        chunkRes = this.cache.get(source, target, core);
      }

      if (!chunkRes) {
        if (i > 0 && config.requestDelayMs > 0) {
          await new Promise((r) => setTimeout(r, config.requestDelayMs));
        }
        chunkRes = await provider.translate({
          text: core,
          source,
          target,
          client: config.client,
          baseUrl: config.baseUrl,
          signal: options?.signal
        });
        if (config.enableCache) {
          this.cache.set(source, target, core, chunkRes);
        }
      }

      if (i === 0) {
        detectedSource = chunkRes.detectedSource;
        firstPronunciation = chunkRes.pronunciation;
        firstDictionary = chunkRes.dictionary;
      }

      translatedParts.push(`${leadingWs}${chunkRes.text}${trailingWs}`);
      options?.onProgress?.(i + 1, chunks.length);
    }

    const finalResult: TranslateResult = {
      text: translatedParts.join(''),
      detectedSource,
      pronunciation: firstPronunciation,
      dictionary: firstDictionary,
      fromCache: false
    };

    if (config.enableCache && chunks.length > 1) {
      this.cache.set(source, target, text, finalResult);
    }

    return finalResult;
  }
}
