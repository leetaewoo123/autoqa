// 다중 검색 조합 방식 선택 헬퍼.
// COMBO_MODE 환경변수로 고른다.
//  - full(기본)  : 전체 조합. 새 검색 화면을 처음 검증할 때 쓴다
//  - pairwise    : 페어와이즈(2-way) 조합. 이후 재검증 때 쓴다
//    전체 조합 후보 중에서, 임의의 두 필드 값 쌍(미입력 포함)이 한 번 이상 나오도록 최소에 가깝게 고른다.
// 페어와이즈로 고른 케이스도 전체 조합 때의 번호(index)를 그대로 쓰므로 두 모드의 결과를 번호로 맞춰볼 수 있다.

export type ComboMode = 'full' | 'pairwise';

export function comboMode(): ComboMode {
  return process.env.COMBO_MODE?.trim().toLowerCase() === 'pairwise' ? 'pairwise' : 'full';
}

// 케이스 이름/describe 제목에 쓰는 이름
export function comboModeLabel(mode: ComboMode = comboMode()): string {
  return mode === 'pairwise' ? '페어와이즈 조합' : '전체 조합';
}

// 후보 조합 중 모든 값 쌍을 덮는 부분집합을 탐욕적으로 고른다 (결정적: 동점이면 앞 후보 우선).
// slotsOf: 조합의 필드별 값(미입력도 하나의 값으로 표시). 반환값은 고른 후보의 인덱스(오름차순)
export function selectPairwise<T>(combos: T[], slotsOf: (c: T) => string[]): number[] {
  const pairsOf = (c: T): string[] => {
    const s = slotsOf(c);
    const pairs: string[] = [];
    for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) pairs.push(`${i}=${s[i]}|${j}=${s[j]}`);
    return pairs;
  };
  const candidatePairs = combos.map(pairsOf);
  const uncovered = new Set(candidatePairs.flat());
  const picked = new Set<number>();

  while (uncovered.size > 0) {
    let best = -1;
    let bestGain = 0;
    candidatePairs.forEach((pairs, i) => {
      if (picked.has(i)) return;
      const gain = pairs.filter((p) => uncovered.has(p)).length;
      if (gain > bestGain) {
        best = i;
        bestGain = gain;
      }
    });
    if (best < 0) break;
    picked.add(best);
    for (const p of candidatePairs[best]) uncovered.delete(p);
  }
  return [...picked].sort((a, b) => a - b);
}

// 현재 모드에 맞게 실행할 조합을 고른다. index는 전체 조합 기준 번호(0-base)
export function pickCombos<T>(combos: T[], slotsOf: (c: T) => string[], mode: ComboMode = comboMode()): { combo: T; index: number }[] {
  const indices = mode === 'pairwise' ? selectPairwise(combos, slotsOf) : combos.map((_, i) => i);
  return indices.map((index) => ({ combo: combos[index], index }));
}
