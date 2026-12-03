import { TokenProvider } from './types';

/**
 * TypeScript port of Stichoza\GoogleTranslate\Tokens\GoogleTokenGenerator.
 * Computes Google Translate's `tk` request token for `client=webapp` requests.
 */
export class GoogleTokenGenerator implements TokenProvider {
  private tkk(): [number, number] {
    // Classic TKK pair used by GoogleTokenGenerator
    return [406398, 561666268 + 1526272306];
  }

  private rl(a: number, b: string): number {
    let val = a;
    for (let c = 0; c < b.length - 2; c += 3) {
      const dChar = b.charAt(c + 2);
      const d = dChar >= 'a' ? dChar.charCodeAt(0) - 87 : Number(dChar);
      const shifted = b.charAt(c + 1) === '+' ? val >>> d : val << d;
      val = b.charAt(c) === '+' ? (val + shifted) & 4294967295 : val ^ shifted;
    }
    return val;
  }

  public generateToken(_source: string, _target: string, text: string): string {
    const [b, dSeed] = this.tkk();
    const bytes: number[] = [];

    for (let g = 0; g < text.length; g++) {
      let l = text.charCodeAt(g);
      if (l < 128) {
        bytes.push(l);
      } else if (l < 2048) {
        bytes.push((l >> 6) | 192);
        bytes.push((l & 63) | 128);
      } else if (
        (l & 0xfc00) === 0xd800 &&
        g + 1 < text.length &&
        (text.charCodeAt(g + 1) & 0xfc00) === 0xdc00
      ) {
        l = 0x10000 + ((l & 0x3ff) << 10) + (text.charCodeAt(++g) & 0x3ff);
        bytes.push((l >> 18) | 240);
        bytes.push(((l >> 12) & 63) | 128);
        bytes.push(((l >> 6) & 63) | 128);
        bytes.push((l & 63) | 128);
      } else {
        bytes.push((l >> 12) | 224);
        bytes.push(((l >> 6) & 63) | 128);
        bytes.push((l & 63) | 128);
      }
    }

    let a = b;
    for (let e = 0; e < bytes.length; e++) {
      a += bytes[e];
      a = this.rl(a, '+-a^+6');
    }
    a = this.rl(a, '+-3^+b+-f');
    a ^= dSeed;
    if (a < 0) {
      a = (a & 2147483647) + 2147483648;
    }
    a %= 1000000;
    return `${a}.${a ^ b}`;
  }
}
