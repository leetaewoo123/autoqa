import { Page, expect } from '@playwright/test';

// 목록 화면 상단의 접혀있는 검색 영역(#search-collapse)을 펼친다.
// 검색 조건이 남아 있거나 직전 상태가 유지되면 이미 펼쳐진 채(Close Search)로 로드될 수 있어,
// 두 버튼 중 먼저 보이는 쪽을 기다린 뒤 접혀 있을 때만 클릭한다
export async function openSearchPanel(page: Page) {
  const openBtn = page.getByText('Open Search');
  const closeBtn = page.getByText('Close Search');
  await expect(openBtn.or(closeBtn).first()).toBeVisible();
  if (await openBtn.isVisible()) {
    await openBtn.click();
  }
  await expect(closeBtn).toBeVisible();
}

// 검색 결과 테이블의 행 목록 (모든 목록 화면이 공통으로 쓰는 구조).
// "No data available" 안내 문구도 <tbody><tr><td>...</td></tr></tbody> 형태로 렌더링돼서,
// 제외하지 않으면 결과가 없을 때도 이 placeholder 행이 "결과 1건"처럼 잡혀버린다
// (hasSearchResults()가 결과 없음 상태를 결과 있음으로 오판하던 원인)
export function searchResultRows(page: Page) {
  return page.locator('#content table tbody tr').filter({ hasNotText: 'No data available' });
}

// 검색 결과가 없는(No data available) 상태인지 확인한다
export async function expectNoSearchResults(page: Page) {
  await expect(page.getByText('No data available')).toBeVisible();
}

// 검색 결과가 1건 이상 있는지 확인한다
export async function expectHasSearchResults(page: Page) {
  await expect(searchResultRows(page).first()).toBeVisible();
}

// 검색 결과가 있는지 없는지 결과에 따라 분기 처리해야 할 때(둘 중 하나가 나타날 때까지 대기 후 boolean 반환) 사용한다.
// 검색 버튼 클릭 직후 곧바로 isVisible()로 단정하면 새로고침이 끝나기 전에 false로 오판할 수 있어,
// "결과 있음" 또는 "No data available" 둘 중 하나가 실제로 나타날 때까지 기다린 뒤 판단한다
export async function hasSearchResults(page: Page): Promise<boolean> {
  await Promise.race([
    searchResultRows(page).first().waitFor({ state: 'visible' }),
    page.getByText('No data available').waitFor({ state: 'visible' }),
  ]);
  return await searchResultRows(page).first().isVisible();
}

// 필드 여러 개에 값을 채운 뒤 Clear 버튼을 누르면 전부 초기화되는지 확인한다
export async function expectClearResetsFields(page: Page, fieldSelectors: string[], clearBtnSelector = '#clear-btn') {
  for (const selector of fieldSelectors) {
    await page.locator(selector).fill('dummy');
  }
  await page.locator(clearBtnSelector).click();
  for (const selector of fieldSelectors) {
    await expect(page.locator(selector)).toHaveValue('');
  }
}

// From~To 범위 필드 사이의 "~" 복사 버튼이 From 값을 To로 복사하는지 확인한다
export async function expectRangeCopyButtonWorks(page: Page, fromSelector: string, toSelector: string, copyBtnSelector: string, value: string) {
  await page.locator(fromSelector).fill(value);
  await page.locator(copyBtnSelector).click();
  await expect(page.locator(toSelector)).toHaveValue(value);
}

// 검색 결과의 특정 열(1-base) 값이 모든 행에서 검색 조건과 정확히 일치하는지 확인한다
// (결과가 "있다/없다"만이 아니라, 실제로 그 결과가 검색한 조건에 맞는 데이터인지까지 검증)
export async function expectAllRowsHaveColumnValue(page: Page, columnIndex: number, expectedValue: string) {
  const cells = searchResultRows(page).locator(`td:nth-child(${columnIndex})`);
  const count = await cells.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    await expect(cells.nth(i)).toHaveText(expectedValue);
  }
}

// 목록에 마스킹되어 표시되는 열(뒤 3자리가 ***로 대체됨)의 값이 검색 조건과 일치하는지 확인한다
export async function expectAllRowsHaveMaskedColumnValue(page: Page, columnIndex: number, expectedValue: string) {
  const masked = expectedValue.slice(0, -3) + '***';
  await expectAllRowsHaveColumnValue(page, columnIndex, masked);
}

// 검색 결과의 특정 열 값이 모든 행에서 비어있지 않은지 확인한다 (체크박스 조건처럼 "값 존재 여부"로 필터링되는 열 검증용)
export async function expectAllRowsColumnNotEmpty(page: Page, columnIndex: number) {
  const cells = searchResultRows(page).locator(`td:nth-child(${columnIndex})`);
  const count = await cells.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    const value = (await cells.nth(i).textContent())?.trim() ?? '';
    expect(value).not.toBe('');
  }
}

// 부분 일치 검색 결과의 특정 열 값이 모두 검색어를 포함하는지 확인한다
export async function expectAllRowsColumnContains(page: Page, columnIndex: number, substring: string) {
  const cells = searchResultRows(page).locator(`td:nth-child(${columnIndex})`);
  const count = await cells.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    const value = (await cells.nth(i).textContent()) ?? '';
    expect(value).toContain(substring);
  }
}

// 검색 결과의 특정 열 값이 모두 [from, to] 범위 안에 있는지 문자열 비교로 확인한다
// (Product ID처럼 고정 길이 영숫자 ID는 문자열 비교 순서가 곧 실제 크기 순서와 같다)
// from/to 중 하나를 생략하면 그 방향은 검사하지 않는다 (From 또는 To만 입력해도 검색되는 케이스 대응)
export async function expectAllRowsColumnWithinRange(page: Page, columnIndex: number, from: string | undefined, to: string | undefined) {
  const cells = searchResultRows(page).locator(`td:nth-child(${columnIndex})`);
  const count = await cells.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    const value = (await cells.nth(i).textContent())?.trim() ?? '';
    if (from !== undefined) expect(value >= from).toBe(true);
    if (to !== undefined) expect(value <= to).toBe(true);
  }
}
