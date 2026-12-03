import * as crypto from 'crypto';
import { TranslateResult } from './types';

/**
 * In-memory LRU cache keyed by SHA-256(source|target|text).
 */
export class TranslationCache {
  private store = new Map<string, TranslateResult>();
  private readonly maxEntries: number;

  constructor(maxEntries: number = 500) {
    this.maxEntries = maxEntries;
  }

  private buildKey(source: string, target: string, text: string): string {
    return crypto
      .createHash('sha256')
      .update(`${source}\u0000${target}\u0000${text}`)
      .digest('hex');
  }

  public get(source: string, target: string, text: string): TranslateResult | undefined {
    const key = this.buildKey(source, target, text);
    const hit = this.store.get(key);
    if (!hit) return undefined;
    // Refresh recency (LRU)
    this.store.delete(key);
    this.store.set(key, hit);
    return { ...hit, fromCache: true };
  }

  public set(source: string, target: string, text: string, value: TranslateResult): void {
    const key = this.buildKey(source, target, text);
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { ...value, fromCache: false });
  }

  public clear(): void {
    this.store.clear();
  }

  public get size(): number {
    return this.store.size;
  }
}
