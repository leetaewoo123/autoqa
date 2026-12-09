export const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const LOWER = 'abcdefghijklmnopqrstuvwxyz';
export const DIGIT = '0123456789';
export const SPECIAL_CHARS = '!@#$%^&*()_+-=[]{};:,.<>?/~`';

export function randomChar(pool: string): string {
  return pool[Math.floor(Math.random() * pool.length)];
}

export function randomKoreanChar(): string {
  const code = 0xac00 + Math.floor(Math.random() * (0xd7a3 - 0xac00 + 1));
  return String.fromCharCode(code);
}

export function shuffle<T>(items: T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function withInjectedChar(base: string, char: string): string {
  if (base.length === 0) return char;
  const index = Math.floor(Math.random() * base.length);
  return base.slice(0, index) + char + base.slice(index + 1);
}
