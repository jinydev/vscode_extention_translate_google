import * as fs from 'fs';
import * as http from 'http';
import * as https from 'https';
import * as tls from 'tls';
import { GoogleTokenGenerator } from './tokenGenerator';
import {
  DictionaryEntry,
  GoogleClientMode,
  TokenProvider,
  TranslateRequest,
  TranslateResult,
  TranslationProvider
} from './types';

const DEFAULT_BASE_URL = 'https://translate.googleapis.com/translate_a/single';
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export interface HttpResponsePayload {
  statusCode: number;
  body: string;
}

export type HttpFetcher = (
  url: string,
  method: 'GET' | 'POST',
  body: string | undefined,
  headers: Record<string, string>,
  signal?: AbortSignal
) => Promise<HttpResponsePayload>;

function getProxyUrlForTarget(target: URL): URL | undefined {
  const noProxy = process.env.NO_PROXY || process.env.no_proxy || '';
  if (noProxy) {
    const entries = noProxy
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const host = target.hostname.toLowerCase();
    for (const entry of entries) {
      if (entry === '*' || host === entry || host.endsWith(`.${entry.replace(/^\./, '')}`)) {
        return undefined;
      }
    }
  }
  const raw =
    target.protocol === 'https:'
      ? process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy
      : process.env.HTTP_PROXY || process.env.http_proxy;
  if (!raw) {
    return undefined;
  }
  try {
    return new URL(raw);
  } catch {
    return undefined;
  }
}

function requestViaHttpConnectProxy(
  target: URL,
  proxy: URL,
  method: 'GET' | 'POST',
  body: string | undefined,
  headers: Record<string, string>,
  signal?: AbortSignal
): Promise<HttpResponsePayload> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Translation cancelled'));
      return;
    }

    const targetPort = Number(target.port) || 443;
    const proxyHeaders: Record<string, string> = {};
    if (proxy.username || proxy.password) {
      const auth = Buffer.from(
        `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`
      ).toString('base64');
      proxyHeaders['Proxy-Authorization'] = `Basic ${auth}`;
    }

    const connectReq = http.request({
      hostname: proxy.hostname,
      port: Number(proxy.port) || 80,
      method: 'CONNECT',
      path: `${target.hostname}:${targetPort}`,
      ...(Object.keys(proxyHeaders).length > 0 ? { headers: proxyHeaders } : {})
    });

    let activeReq: http.ClientRequest | undefined;
    let activeSocket: tls.TLSSocket | undefined;
    let rawSocket: import('net').Socket | undefined;
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };

    const fail = (err: Error) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      connectReq.destroy();
      activeReq?.destroy();
      activeSocket?.destroy();
      rawSocket?.destroy();
      reject(err);
    };

    const timer = setTimeout(() => {
      fail(new Error('Google Translate request timed out'));
    }, 15000);

    const onAbort = () => {
      fail(new Error('Translation cancelled'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    connectReq.on('error', fail);

    connectReq.on('connect', (res, socket) => {
      rawSocket = socket;
      if (res.statusCode !== 200) {
        fail(new Error(`Proxy CONNECT failed with HTTP ${res.statusCode}`));
        return;
      }

      const caFiles = [process.env.NODE_EXTRA_CA_CERTS, process.env.SSL_CERT_FILE].filter(
        (p): p is string => Boolean(p && fs.existsSync(p))
      );
      const ca =
        caFiles.length > 0
          ? [...tls.rootCertificates, ...Array.from(new Set(caFiles)).map((p) => fs.readFileSync(p, 'utf8'))]
          : undefined;

      const tlsSocket = tls.connect({
        socket,
        servername: target.hostname,
        ...(ca ? { ca } : {})
      });
      activeSocket = tlsSocket;
      tlsSocket.on('error', fail);

      tlsSocket.once('secureConnect', () => {
        if (settled) {
          return;
        }
        activeReq = http.request(
          {
            hostname: target.hostname,
            path: target.pathname + target.search,
            method,
            headers: {
              Host: target.port ? `${target.hostname}:${target.port}` : target.hostname,
              ...headers,
              Connection: 'close'
            },
            agent: false,
            createConnection: () => tlsSocket
          },
          (httpRes) => {
            const chunks: Buffer[] = [];
            httpRes.on('data', (chunk: Buffer) => chunks.push(chunk));
            httpRes.on('end', () => {
              if (settled) {
                return;
              }
              settled = true;
              cleanup();
              tlsSocket.destroy();
              socket.destroy();
              resolve({
                statusCode: httpRes.statusCode || 0,
                body: Buffer.concat(chunks).toString('utf8')
              });
            });
          }
        );

        activeReq.on('error', fail);

        if (method === 'POST' && body) {
          activeReq.write(body);
        }
        activeReq.end();
      });
    });

    connectReq.end();
  });
}

/**
 * Default zero-dependency Node.js HTTP/HTTPS fetcher with proxy, timeout & AbortSignal support.
 */
export async function defaultNodeFetcher(
  url: string,
  method: 'GET' | 'POST',
  body: string | undefined,
  headers: Record<string, string>,
  signal?: AbortSignal
): Promise<HttpResponsePayload> {
  if (signal?.aborted) {
    throw new Error('Translation cancelled');
  }

  const parsed = new URL(url);
  const proxy = getProxyUrlForTarget(parsed);
  if (proxy && parsed.protocol === 'https:') {
    return requestViaHttpConnectProxy(parsed, proxy, method, body, headers, signal);
  }

  // Prefer built-in fetch (Node 18+ / VS Code Extension Host) when available
  if (typeof globalThis.fetch === 'function' && !proxy) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('Google Translate request timed out')), 15000);
    const onAbort = () => controller.abort(new Error('Translation cancelled'));
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const response = await globalThis.fetch(url, {
        method,
        headers,
        body: method === 'POST' ? body : undefined,
        signal: controller.signal
      });
      const text = await response.text();
      return { statusCode: response.status, body: text };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  return new Promise((resolve, reject) => {
    const transport = parsed.protocol === 'http:' ? http : https;
    const req = transport.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
        path: parsed.pathname + parsed.search,
        method,
        headers,
        timeout: 15000
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode || 0,
            body: Buffer.concat(chunks).toString('utf8')
          });
        });
      }
    );

    const onAbort = () => {
      req.destroy(new Error('Translation cancelled'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    req.on('timeout', () => {
      req.destroy(new Error('Google Translate request timed out'));
    });

    req.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort);
      reject(err);
    });

    req.on('close', () => {
      signal?.removeEventListener('abort', onAbort);
    });

    if (method === 'POST' && body) {
      req.write(body);
    }
    req.end();
  });
}

/**
 * Parse the nested JSON array returned by Google Translate's `translate_a/single` endpoint.
 */
export function parseGoogleSingleResponse(rawJson: any, fallbackSource: string): TranslateResult {
  if (!Array.isArray(rawJson) || !Array.isArray(rawJson[0])) {
    throw new Error('Unexpected response format from Google Translate');
  }

  let translated = '';
  let pronunciation: string | undefined;

  for (const segment of rawJson[0]) {
    if (Array.isArray(segment)) {
      if (typeof segment[0] === 'string') {
        translated += segment[0];
      }
      if (typeof segment[2] === 'string' && segment[2].trim()) {
        pronunciation = segment[2].trim();
      }
    }
  }

  const detectedSource =
    typeof rawJson[2] === 'string' && rawJson[2].trim() ? rawJson[2].trim() : fallbackSource;

  let dictionary: DictionaryEntry[] | undefined;
  if (Array.isArray(rawJson[1])) {
    dictionary = rawJson[1]
      .filter((entry: any) => Array.isArray(entry) && typeof entry[0] === 'string' && Array.isArray(entry[1]))
      .map((entry: any) => ({
        pos: String(entry[0]),
        terms: entry[1].filter((t: any) => typeof t === 'string').slice(0, 8)
      }))
      .filter((d: DictionaryEntry) => d.terms.length > 0);
  }

  return {
    text: translated,
    detectedSource,
    pronunciation,
    dictionary: dictionary && dictionary.length > 0 ? dictionary : undefined
  };
}

/**
 * Free Google Translate provider replicating `stichoza/google-translate-php`:
 * - Uses `translate_a/single` with `client=gtx` (default) or `webapp` (+ `tk` token)
 * - Auto-switches GET -> POST for longer texts
 * - Exponential backoff retry on HTTP 429 / 5xx + automatic `gtx <-> webapp` fallback
 */
export class GoogleFreeProvider implements TranslationProvider {
  private readonly tokenProvider: TokenProvider;
  private readonly fetcher: HttpFetcher;
  private readonly maxRetries: number;
  private readonly baseRetryDelayMs: number;

  constructor(options?: {
    tokenProvider?: TokenProvider;
    fetcher?: HttpFetcher;
    maxRetries?: number;
    baseRetryDelayMs?: number;
  }) {
    this.tokenProvider = options?.tokenProvider || new GoogleTokenGenerator();
    this.fetcher = options?.fetcher || defaultNodeFetcher;
    this.maxRetries = options?.maxRetries ?? 3;
    this.baseRetryDelayMs = options?.baseRetryDelayMs ?? 800;
  }

  private buildRequestUrl(
    baseUrl: string,
    client: GoogleClientMode,
    source: string,
    target: string,
    text: string,
    usePost: boolean
  ): { url: string; body?: string } {
    const params = new URLSearchParams();
    params.set('client', client);
    params.set('sl', source || 'auto');
    params.set('tl', target);
    params.set('hl', target);
    params.append('dt', 't');
    params.append('dt', 'bd');
    params.append('dt', 'rm');
    params.append('dt', 'qca');
    params.set('ie', 'UTF-8');
    params.set('oe', 'UTF-8');
    params.set('otf', '1');
    params.set('ssel', '0');
    params.set('tsel', '0');
    params.set('kc', '7');

    if (client === 'webapp') {
      params.set('tk', this.tokenProvider.generateToken(source || 'auto', target, text));
    }

    if (usePost) {
      const formBody = new URLSearchParams({ q: text }).toString();
      return { url: `${baseUrl}?${params.toString()}`, body: formBody };
    }

    params.set('q', text);
    return { url: `${baseUrl}?${params.toString()}` };
  }

  public async translate(request: TranslateRequest): Promise<TranslateResult> {
    const { text, source, target, signal } = request;
    if (!text.trim()) {
      return { text, detectedSource: source || 'auto' };
    }

    const baseUrl = (request.baseUrl || DEFAULT_BASE_URL).trim() || DEFAULT_BASE_URL;
    let currentClient: GoogleClientMode = request.client || 'gtx';
    const usePost = Buffer.byteLength(text, 'utf8') > 1200;

    let lastError: Error | undefined;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      if (signal?.aborted) {
        throw new Error('Translation cancelled');
      }

      const { url, body } = this.buildRequestUrl(
        baseUrl,
        currentClient,
        source,
        target,
        text,
        usePost
      );

      const headers: Record<string, string> = {
        'User-Agent': USER_AGENT,
        Accept: 'application/json, text/plain, */*'
      };
      if (usePost && body) {
        headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=utf-8';
        headers['Content-Length'] = String(Buffer.byteLength(body, 'utf8'));
      }

      try {
        const res = await this.fetcher(url, usePost ? 'POST' : 'GET', body, headers, signal);

        if (res.statusCode >= 200 && res.statusCode < 300) {
          const parsed = JSON.parse(res.body);
          return parseGoogleSingleResponse(parsed, source || 'auto');
        }

        // Retryable rate-limit or transient server error
        if (res.statusCode === 429 || res.statusCode === 403 || res.statusCode >= 500) {
          lastError = new Error(`Google Translate HTTP ${res.statusCode}`);
          // Switch client mode on retry (gtx <-> webapp)
          currentClient = currentClient === 'gtx' ? 'webapp' : 'gtx';
          if (attempt < this.maxRetries) {
            const backoff = this.baseRetryDelayMs * Math.pow(2, attempt);
            await new Promise((r) => setTimeout(r, backoff));
            continue;
          }
        } else {
          throw new Error(`Google Translate failed with HTTP ${res.statusCode}`);
        }
      } catch (err: any) {
        if (signal?.aborted || err?.message === 'Translation cancelled') {
          throw new Error('Translation cancelled');
        }
        lastError = err instanceof Error ? err : new Error(String(err));
        if (attempt < this.maxRetries) {
          currentClient = currentClient === 'gtx' ? 'webapp' : 'gtx';
          const backoff = this.baseRetryDelayMs * Math.pow(2, attempt);
          await new Promise((r) => setTimeout(r, backoff));
          continue;
        }
      }
    }

    throw lastError || new Error('Google Translate request failed');
  }
}
