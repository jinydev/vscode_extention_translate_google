export type GoogleClientMode = 'gtx' | 'webapp';

export interface TranslateRequest {
  text: string;
  source: string;
  target: string;
  client?: GoogleClientMode;
  baseUrl?: string;
  signal?: AbortSignal;
}

export interface DictionaryEntry {
  pos: string;
  terms: string[];
}

export interface TranslateResult {
  text: string;
  detectedSource: string;
  pronunciation?: string;
  dictionary?: DictionaryEntry[];
  fromCache?: boolean;
}

export interface TokenProvider {
  generateToken(source: string, target: string, text: string): string;
}

export interface TranslationProvider {
  translate(request: TranslateRequest): Promise<TranslateResult>;
}

export interface TranslatorConfig {
  sourceLanguage: string;
  targetLanguage: string;
  client: GoogleClientMode;
  baseUrl: string;
  chunkSize: number;
  requestDelayMs: number;
  enableCache: boolean;
  googleApiKey?: string;
}
