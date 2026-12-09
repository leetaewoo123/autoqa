import { test, expect } from '@playwright/test';
import { selectPairwise, pickCombos } from '../../helper/form/comboMode';
import { runCase, setReportSheet, flushReport } from '../../helper/report/report';

// 프레임워크 자체 검증: 페어와이즈 조합 선택 알고리즘이 "모든 값 쌍을 한 번 이상 덮는다"는 약속을 지키는지 확인한다.
// (브라우저 없이 순수 함수만 검증)
setReportSheet('pairwise');

test.afterAll(async () => {
  await flushReport();
});

// 필드별 값 개수로 전체 데카르트 곱을 만든다 (예: [2, 3] → [['0','0'], ['0','1'], ...])
function cartesian(sizes: number[]): string[][] {
  return sizes.reduce<string[][]>((acc, n) => acc.flatMap((c) => Array.from({ length: n }, (_, v) => [...c, String(v)])), [[]]);
}

// 전체 조합에 등장하는 모든 (필드 i 값, 필드 j 값) 쌍이 선택된 조합에도 등장하는지
function uncoveredPairs(all: string[][], picked: string[][]): string[] {
  const key = (c: string[], i: number, j: number) => `${i}=${c[i]}|${j}=${c[j]}`;
  const covered = new Set<string>();
  for (const c of picked) for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) covered.add(key(c, i, j));
  const missing = new Set<string>();
  for (const c of all) for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) if (!covered.has(key(c, i, j))) missing.add(key(c, i, j));
  return [...missing];
}

const SHAPES: { label: string; sizes: number[] }[] = [
  { label: '3필드 x 3값', sizes: [3, 3, 3] },
  { label: '상품 검색 화면과 같은 모양 (3/4/3/5/2)', sizes: [3, 4, 3, 5, 2] },
  { label: '값 개수가 고르지 않은 6필드', sizes: [2, 5, 3, 2, 4, 3] },
];

test.describe('페어와이즈 조합 선택', () => {
  for (const shape of SHAPES) {
    test(`모든 값 쌍을 덮는다: ${shape.label}`, async () => {
      const all = cartesian(shape.sizes);
      const indices = selectPairwise(all, (c) => c);
      const picked = indices.map((i) => all[i]);
      await runCase('알고리즘', `모든 값 쌍 커버: ${shape.label}`, `전체 ${all.length}개`, '누락된 값 쌍 0개, 전체보다 적은 조합', async () => {
        expect(uncoveredPairs(all, picked)).toEqual([]);
        expect(picked.length).toBeLessThan(all.length);
        // 두 필드의 값 개수 곱(가장 큰 두 필드)이 이론적 최소 케이스 수다
        const [a, b] = [...shape.sizes].sort((x, y) => y - x);
        expect(picked.length).toBeGreaterThanOrEqual(a * b);
      });
      test.info().annotations.push({ type: '조합 수', description: `${all.length} → ${picked.length}` });
    });
  }

  test('같은 입력이면 항상 같은 조합을 고른다 (결정적)', async () => {
    const all = cartesian([3, 4, 3, 5, 2]);
    await runCase('알고리즘', '결정적 선택', '같은 입력으로 2회 실행', '두 결과가 동일', async () => {
      expect(selectPairwise(all, (c) => c)).toEqual(selectPairwise(all, (c) => c));
    });
  });

  // 페어와이즈로 고른 케이스도 전체 조합 때의 번호를 그대로 써서 두 모드의 결과를 번호로 맞춰볼 수 있어야 한다
  test('페어와이즈 케이스 번호는 전체 조합 번호와 같다', async () => {
    const all = cartesian([2, 3, 2]);
    await runCase('알고리즘', '케이스 번호 유지', '전체/페어와이즈 비교', '같은 번호는 같은 조합', async () => {
      const full = pickCombos(all, (c) => c, 'full');
      const pairwise = pickCombos(all, (c) => c, 'pairwise');
      expect(full.map((f) => f.index)).toEqual(all.map((_, i) => i));
      for (const p of pairwise) expect(p.combo).toEqual(full[p.index].combo);
    });
  });
});
