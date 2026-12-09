import { UPPER, LOWER, DIGIT, SPECIAL_CHARS, randomChar, randomKoreanChar, shuffle, withInjectedChar } from './common';

const ALNUM = UPPER + LOWER + DIGIT;

function generateAlnumString(length: number): string {
  if (length <= 0) return '';
  const required = [randomChar(UPPER), randomChar(LOWER), randomChar(DIGIT)].slice(0, length);
  const rest = Array.from({ length: length - required.length }, () => randomChar(ALNUM));
  return shuffle([...required, ...rest]).join('');
}

export interface FieldValidationTestData {
  /** 0자 */
  length0: string;
  /** n-1자 */
  lengthUnder: string;
  /** n+1자 */
  lengthOver: string;
  /** n자, 영문 대소문자 + 숫자 조합 (성공 케이스) */
  valid: string;
  /** 성공 케이스 + 공백 조합, n자 유지 */
  withSpace: string;
  /** 성공 케이스 + 한글 조합, n자 유지 */
  withKorean: string;
  /** 성공 케이스 + 특수문자 조합, n자 유지 */
  withSpecialChar: string;
}

export function generateFieldValidationTestData(n: number): FieldValidationTestData {
  const valid = generateAlnumString(n);

  return {
    length0: '',
    lengthUnder: generateAlnumString(n - 1),
    lengthOver: generateAlnumString(n + 1),
    valid,
    withSpace: withInjectedChar(valid, ' '),
    withKorean: withInjectedChar(valid, randomKoreanChar()),
    withSpecialChar: withInjectedChar(valid, randomChar(SPECIAL_CHARS)),
  };
}
