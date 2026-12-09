import { test, expect, Page } from '@playwright/test';
import { searchResultRows, expectNoSearchResults, expectHasSearchResults } from './search';
import { totalCountFromLabel } from './pagination';
import { recordResult } from '../report/report';
import { pickCombos, comboModeLabel } from './comboMode';

// 검색 화면 다중 검색 "전체 조합" 공용 헬퍼.
// 필드마다 값 수준(일치/불일치/부분일치/체크 등)을 정의하면, 미입력까지 포함한 모든 조합 중
// 조건이 minApplied개 이상인 것을 생성해 테스트로 등록하고 기대 결과를 자동으로 판정한다.
// COMBO_MODE=pairwise면 그중 페어와이즈 조합만 등록한다 (comboMode.ts 참고).
//
// 판정 방식: 각 수준은 "이 레코드가 이 조건을 만족하는가"(matches)를 안다.
//  - 대상(target)이 모든 조건을 만족 → 결과가 있고, 결과 안에 대상이 포함되어야 함
//  - 아니면 불일치용 다른 레코드(other)가 모든 조건을 만족 → 결과 안에 other가 포함되어야 함
//    (텍스트 조건이 전부 다른 레코드 값이면 사실상 그 레코드를 검색한 것)
//  - 둘 다 아님(대상 값과 다른 레코드 값이 섞임 등) → No data (AND 조건)
// universe(화면의 전체 레코드 목록)를 주면 더 엄격하게: 조건을 만족하는 레코드 집합을 계산해
// 검색 결과와 정확히 같은지 비교한다 (짧은 ID가 LIKE로 다른 레코드까지 걸리는 경우도 정확히 판정)

export interface ComboLevel<R> {
  label: string; // 사람이 읽는 조건 이름 (예: 'Product ID 일치')
  apply: (page: Page, target: R, other: R) => Promise<void>; // 검색 폼에 입력
  matches: (rec: R, target: R, other: R) => boolean; // 레코드가 이 조건을 만족하는지
  verifyRows?: (page: Page, target: R, other: R) => Promise<void>; // 결과 행 전체가 조건을 만족하는지
  input?: (target: R, other: R) => string; // 리포트 '입력값'에 남길 실제 입력 내용 (예: 'Group Name="서울"')
}

// 필드 하나의 값 수준 목록 (미입력은 자동으로 추가된다)
export type ComboField<R> = ComboLevel<R>[];

export interface ComboTarget<R> {
  label: string; // 예: '일반 상품', '기본 상품'
  target: () => R;
  other: () => R; // 불일치 값으로 섞어 넣을 다른 레코드
  // 알려진 버그로 실패가 예상되는 조합이면 사유를 반환 (test.fail 처리)
  knownBug?: (levels: ComboLevel<R>[], basisIsTarget: boolean) => string | undefined;
}

export interface FullComboConfig<R> {
  describeTitle: string;
  casePrefix?: string; // 기본: 모드에 따라 '전체 조합' / '페어와이즈 조합'
  fields: ComboField<R>[];
  targets: ComboTarget<R>[];
  getPage: () => Page;
  idOf: (rec: R) => string; // 결과 행에서 레코드를 식별할 값
  idColumn: number; // 그 값이 표시되는 열(1-base)
  universe?: () => R[]; // 전체 레코드 목록 (데이터가 적은 화면에서 결과 집합을 정확히 비교할 때)
  minApplied?: number; // 기본 2 (다중 검색)
  submit?: (page: Page) => Promise<void>;
}

// 모든 필드의 (값 수준 + 미입력) 데카르트 곱 중 적용 조건이 minApplied개 이상인 조합을 필드 자리 그대로 만든다
// (null = 미입력. 페어와이즈 선택 때 미입력도 하나의 값으로 쓰기 위해 자리를 유지한다)
function buildComboSlots<R>(fields: ComboField<R>[], minApplied: number): (ComboLevel<R> | null)[][] {
  let combos: (ComboLevel<R> | null)[][] = [[]];
  for (const field of fields) {
    const next: (ComboLevel<R> | null)[][] = [];
    for (const combo of combos) {
      for (const level of [...field, null]) next.push([...combo, level]);
    }
    combos = next;
  }
  return combos.filter((c) => c.filter((l) => l !== null).length >= minApplied);
}

const appliedLevels = <R>(slots: (ComboLevel<R> | null)[]) => slots.filter((l): l is ComboLevel<R> => l !== null);

// 모든 필드의 (값 수준 + 미입력) 데카르트 곱 중 적용 조건이 minApplied개 이상인 조합만 만든다
export function buildFullCombos<R>(fields: ComboField<R>[], minApplied = 2): ComboLevel<R>[][] {
  return buildComboSlots(fields, minApplied).map(appliedLevels);
}

export function comboLabel<R>(levels: ComboLevel<R>[]): string {
  return levels.map((l) => l.label).join(' + ');
}

// 리포트 '입력값' 열: 조건 이름 대신 실제로 입력한 값을 나열한다 (input이 없으면 조건 이름)
export function comboInputText<R>(levels: ComboLevel<R>[], target: R, other: R): string {
  return levels.map((l) => l.input?.(target, other) ?? l.label).join(' + ');
}

// 조합의 기대 결과: 결과에 나와야 하는 기준 레코드(basis) 또는 null(No data)
export function expectedBasis<R>(levels: ComboLevel<R>[], target: R, other: R): { basis: R | null; basisIsTarget: boolean } {
  if (levels.every((l) => l.matches(target, target, other))) return { basis: target, basisIsTarget: true };
  if (levels.every((l) => l.matches(other, target, other))) return { basis: other, basisIsTarget: false };
  return { basis: null, basisIsTarget: false };
}

async function defaultSubmit(page: Page) {
  // 검색 전 화면에도 결과 행이 있을 수 있어, 전체 페이지가 다시 로드되는 걸 기다린 뒤에 판단한다
  await Promise.all([page.waitForEvent('load'), page.locator('#search-btn').click()]);
}

async function visibleIds(page: Page, idColumn: number): Promise<string[]> {
  return (await searchResultRows(page).locator(`td:nth-child(${idColumn})`).allTextContents()).map((c) => c.trim());
}

// 결과가 한 페이지를 넘으면 같은 검색 조건으로 size=100 페이지를 다시 열어 전체 결과를 읽는다
async function showAllResults(page: Page, idColumn: number): Promise<string[]> {
  const ids = await visibleIds(page, idColumn);
  const total = await totalCountFromLabel(page).catch(() => ids.length);
  if (total <= ids.length) return ids;
  const url = new URL(page.url());
  url.searchParams.set('size', '100');
  url.searchParams.set('page', '1');
  await page.goto(url.toString());
  return visibleIds(page, idColumn);
}

async function expectContainsRecord(page: Page, idColumn: number, id: string) {
  let ids = await visibleIds(page, idColumn);
  if (ids.includes(id)) return;
  const total = await totalCountFromLabel(page).catch(() => ids.length);
  if (total > ids.length) {
    const url = new URL(page.url());
    url.searchParams.set('size', '100');
    url.searchParams.set('page', '1');
    await page.goto(url.toString());
    ids = await visibleIds(page, idColumn);
  }
  expect(ids, `결과에 ${id}가 포함되어야 함`).toContain(id);
}

// 전체 조합(또는 COMBO_MODE=pairwise면 페어와이즈 조합) 테스트를 describe 하나로 등록한다
export function defineFullComboTests<R>(cfg: FullComboConfig<R>) {
  const picked = pickCombos(buildComboSlots(cfg.fields, cfg.minApplied ?? 2), (slots) => slots.map((l) => l?.label ?? '미입력'));
  const modeLabel = comboModeLabel();
  const prefix = cfg.casePrefix ?? modeLabel;
  const submit = cfg.submit ?? defaultSubmit;

  test.describe(cfg.describeTitle.replace('전체 조합', modeLabel), () => {
    for (const t of cfg.targets) {
      picked.forEach(({ combo, index }) => {
        const levels = appliedLevels(combo);
        const caseName = `${prefix} [${t.label}] #${index + 1} (${comboLabel(levels)})`;
        test(caseName, async () => {
          const page = cfg.getPage();
          const target = t.target();
          const other = t.other();
          const { basis, basisIsTarget } = expectedBasis(levels, target, other);
          const bug = t.knownBug?.(levels, basisIsTarget && basis !== null);
          if (bug) test.fail(true, bug);

          // universe가 있으면 조건을 만족하는 레코드 집합(대상/다른 레코드 포함)을 정확히 계산한다
          let expectedIds: string[] | undefined;
          if (cfg.universe) {
            const all = [...cfg.universe(), target, other];
            const matched = all.filter((rec) => levels.every((l) => l.matches(rec, target, other)));
            expectedIds = [...new Set(matched.map(cfg.idOf))].sort();
          }
          const expectResults = expectedIds ? expectedIds.length > 0 : basis !== null;

          const expected = !expectResults
            ? 'No data available'
            : expectedIds
              ? `결과 ${expectedIds.length}건 (${expectedIds.join(', ')})`
              : `결과에 ${cfg.idOf(basis!)} 포함, 조건 모두 만족`;
          const value = `[${t.label}] ${comboInputText(levels, target, other)}`;
          try {
            for (const level of levels) await level.apply(page, target, other);
            await submit(page);

            if (!expectResults) {
              await expectNoSearchResults(page);
            } else {
              await expectHasSearchResults(page);
              for (const level of levels) await level.verifyRows?.(page, target, other);
              if (expectedIds) {
                const actual = [...new Set(await showAllResults(page, cfg.idColumn))].sort();
                if (expectedIds.length <= 100) {
                  expect(actual, '검색 결과 집합이 조건을 만족하는 레코드 집합과 같아야 함').toEqual(expectedIds);
                } else {
                  // 100건을 넘으면 한 화면에 다 볼 수 없어, 총 건수 일치 + 보이는 결과가 모두 기대 집합 안인지로 비교한다
                  expect(await totalCountFromLabel(page), '검색 결과 총 건수').toBe(expectedIds.length);
                  const expectedSet = new Set(expectedIds);
                  for (const id of actual) expect(expectedSet.has(id), `${id}는 조건을 만족해야 함`).toBe(true);
                }
              } else {
                await expectContainsRecord(page, cfg.idColumn, cfg.idOf(basis!));
              }
            }
            recordResult('다중 검색', caseName, value, expected, 'PASS');
          } catch (e) {
            recordResult('다중 검색', caseName, value, expected, 'FAIL');
            throw e;
          }
        });
      });
    }
  });
}

// ---- 자주 쓰는 값 수준 생성기 ----

// 정확 일치 텍스트 필드 (ID 등): 대상 값 = 일치, 다른 레코드 값 = 불일치
// displayOf: 목록에 값이 가공되어 표시될 때(예: 마스킹) 표시 형태로 바꿔 비교한다
export function exactTextLevels<R>(
  fieldLabel: string,
  selector: string,
  get: (r: R) => string,
  column?: number,
  displayOf: (v: string) => string = (v) => v
): ComboField<R> {
  const verify = (pick: 'target' | 'other') => async (page: Page, t: R, o: R) => {
    if (column === undefined) return;
    const expected = displayOf(get(pick === 'target' ? t : o));
    const cells = await searchResultRows(page).locator(`td:nth-child(${column})`).allTextContents();
    for (const c of cells) expect(c.trim()).toBe(expected);
  };
  return [
    {
      label: `${fieldLabel} 일치`,
      apply: (page, t) => page.locator(selector).fill(get(t)),
      matches: (rec, t) => get(rec) === get(t),
      verifyRows: verify('target'),
      input: (t) => `${fieldLabel}="${get(t)}"`,
    },
    {
      label: `${fieldLabel} 불일치`,
      apply: (page, _t, o) => page.locator(selector).fill(get(o)),
      matches: (rec, _t, o) => get(rec) === get(o),
      verifyRows: verify('other'),
      input: (_t, o) => `${fieldLabel}="${get(o)}"`,
    },
  ];
}

// 부분 일치(LIKE, 대소문자 무시) 텍스트 필드 (이름 등): 완전일치 / 부분일치 / 불일치(다른 레코드 전체 이름)
export function likeTextLevels<R>(
  fieldLabel: string,
  selector: string,
  get: (r: R) => string,
  partialOf: (s: string) => string,
  column?: number
): ComboField<R> {
  const like = (value: string, keyword: string) => value.toLowerCase().includes(keyword.toLowerCase());
  const verify = (keywordOf: (t: R, o: R) => string) => async (page: Page, t: R, o: R) => {
    if (column === undefined) return;
    const keyword = keywordOf(t, o);
    const cells = await searchResultRows(page).locator(`td:nth-child(${column})`).allTextContents();
    for (const c of cells) expect(like(c.trim(), keyword), `"${c.trim()}"에 "${keyword}" 포함`).toBe(true);
  };
  return [
    {
      label: `${fieldLabel} 완전일치`,
      apply: (page, t) => page.locator(selector).fill(get(t)),
      matches: (rec, t) => like(get(rec), get(t)),
      verifyRows: verify((t) => get(t)),
      input: (t) => `${fieldLabel}="${get(t)}"`,
    },
    {
      label: `${fieldLabel} 부분일치`,
      apply: (page, t) => page.locator(selector).fill(partialOf(get(t))),
      matches: (rec, t) => like(get(rec), partialOf(get(t))),
      verifyRows: verify((t) => partialOf(get(t))),
      input: (t) => `${fieldLabel}="${partialOf(get(t))}"`,
    },
    {
      label: `${fieldLabel} 불일치`,
      apply: (page, _t, o) => page.locator(selector).fill(get(o)),
      matches: (rec, _t, o) => like(get(rec), get(o)),
      verifyRows: verify((_t, o) => get(o)),
      input: (_t, o) => `${fieldLabel}="${get(o)}"`,
    },
  ];
}

// 선택박스 필드: 대상의 값 = 일치, mismatchValue(대상과 다른 값) = 불일치
export function selectLevels<R>(
  fieldLabel: string,
  selector: string,
  get: (r: R) => string,
  mismatchValue: (t: R, o: R) => string,
  verifyColumn?: { column: number; labelOf: (value: string) => string }
): ComboField<R> {
  const verify = (valueOf: (t: R, o: R) => string) => async (page: Page, t: R, o: R) => {
    if (!verifyColumn) return;
    const expected = verifyColumn.labelOf(valueOf(t, o));
    const cells = await searchResultRows(page).locator(`td:nth-child(${verifyColumn.column})`).allTextContents();
    for (const c of cells) expect(c.trim()).toBe(expected);
  };
  // 선택박스 값은 화면 표시 이름을 알면 그 이름으로 남긴다
  const shown = (value: string) => (verifyColumn ? `${verifyColumn.labelOf(value)}(${value})` : value);
  return [
    {
      label: `${fieldLabel} 일치`,
      apply: async (page, t) => {
        await page.locator(selector).selectOption(get(t));
      },
      matches: (rec, t) => get(rec) === get(t),
      verifyRows: verify((t) => get(t)),
      input: (t) => `${fieldLabel}=${shown(get(t))}`,
    },
    {
      label: `${fieldLabel} 불일치`,
      apply: async (page, t, o) => {
        await page.locator(selector).selectOption(mismatchValue(t, o));
      },
      matches: (rec, t, o) => get(rec) === mismatchValue(t, o),
      verifyRows: verify((t, o) => mismatchValue(t, o)),
      input: (t, o) => `${fieldLabel}=${shown(mismatchValue(t, o))}`,
    },
  ];
}

// 범위 필드(From~To): 범위 일치(대상~대상) / 범위 불일치(다른 레코드~다른 레코드) / From만(대상 이상) / To만(대상 이하)
// 기본은 문자열 비교(고정 길이 ID 등). 가격처럼 숫자로 비교해야 하는 필드는 compare에 numericCompare를 넘긴다
export const stringCompare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export const numericCompare = (a: string, b: string) => Number(a) - Number(b);

export function rangeLevels<R>(
  fieldLabel: string,
  fromSelector: string,
  toSelector: string,
  get: (r: R) => string,
  column?: number,
  compare: (a: string, b: string) => number = stringCompare
): ComboField<R> {
  const verify = (check: (v: string, t: R, o: R) => boolean, desc: string) => async (page: Page, t: R, o: R) => {
    if (column === undefined) return;
    const cells = await searchResultRows(page).locator(`td:nth-child(${column})`).allTextContents();
    for (const c of cells) expect(check(c.trim(), t, o), `${c.trim()} ${desc}`).toBe(true);
  };
  const eq = (a: string, b: string) => compare(a, b) === 0;
  const gte = (a: string, b: string) => compare(a, b) >= 0;
  const lte = (a: string, b: string) => compare(a, b) <= 0;
  return [
    {
      label: `${fieldLabel} 범위 일치`,
      apply: async (page, t) => {
        await page.locator(fromSelector).fill(get(t));
        await page.locator(toSelector).fill(get(t));
      },
      matches: (rec, t) => eq(get(rec), get(t)),
      verifyRows: verify((v, t) => eq(v, get(t)), '범위(대상) 안'),
      input: (t) => `${fieldLabel}=${get(t)}~${get(t)}`,
    },
    {
      label: `${fieldLabel} 범위 불일치`,
      apply: async (page, _t, o) => {
        await page.locator(fromSelector).fill(get(o));
        await page.locator(toSelector).fill(get(o));
      },
      matches: (rec, _t, o) => eq(get(rec), get(o)),
      verifyRows: verify((v, _t, o) => eq(v, get(o)), '범위(다른 레코드) 안'),
      input: (_t, o) => `${fieldLabel}=${get(o)}~${get(o)}`,
    },
    {
      label: `${fieldLabel} From만`,
      apply: (page, t) => page.locator(fromSelector).fill(get(t)),
      matches: (rec, t) => gte(get(rec), get(t)),
      verifyRows: verify((v, t) => gte(v, get(t)), 'From 이상'),
      input: (t) => `${fieldLabel}=${get(t)}~`,
    },
    {
      label: `${fieldLabel} To만`,
      apply: (page, t) => page.locator(toSelector).fill(get(t)),
      matches: (rec, t) => lte(get(rec), get(t)),
      verifyRows: verify((v, t) => lte(v, get(t)), 'To 이하'),
      input: (t) => `${fieldLabel}=~${get(t)}`,
    },
  ];
}

// 체크박스 필터 필드: 체크 시 flag가 true인 레코드만 조회
export function checkboxLevels<R>(fieldLabel: string, selector: string, flag: (r: R) => boolean, verifyNotEmptyColumn?: number): ComboField<R> {
  return [
    {
      label: `${fieldLabel} 체크`,
      apply: (page) => page.locator(selector).check(),
      input: () => `${fieldLabel}=체크`,
      matches: (rec) => flag(rec),
      verifyRows: async (page) => {
        if (verifyNotEmptyColumn === undefined) return;
        const cells = await searchResultRows(page).locator(`td:nth-child(${verifyNotEmptyColumn})`).allTextContents();
        for (const c of cells) expect(c.trim()).not.toBe('');
      },
    },
  ];
}
