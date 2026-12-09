export interface NumericFieldValidationTestData {
  /** 0자리 (미입력, 예외 케이스) */
  empty: string;
  /** n자리 이내 임의의 숫자 (성공 케이스), 예: n=3이면 0~999 */
  valid: string;
}

// maxValue를 지정하면 자릿수(n)로 나오는 범위보다 값 자체의 상한이 더 낮은 필드(예: 어떤 ID는
// 5자리(최대 99999)까지 입력 가능하지만 실제 유효 범위는 0~65535)에서 그 상한을 넘지 않도록 한다
export function generateNumericFieldTestData(n: number, maxValue?: number): NumericFieldValidationTestData {
  const digitMax = 10 ** n;
  const upperBoundExclusive = maxValue !== undefined ? Math.min(digitMax, maxValue + 1) : digitMax;
  const valid = String(Math.floor(Math.random() * upperBoundExclusive));

  return {
    empty: '',
    valid,
  };
}
