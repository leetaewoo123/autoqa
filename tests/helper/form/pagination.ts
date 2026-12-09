import { Page } from '@playwright/test';

// 목록 화면 상단의 Page Size select (모든 목록 화면이 공통으로 쓰는 구조)
export function pageSizeSelect(page: Page) {
  return page.locator('#page-size');
}

// Page Size를 선택한다 (select 변경 시 전체 페이지가 새로 로드되므로 URL에 반영될 때까지 기다린다)
// 이미 선택되어 있는 값을 다시 선택하는 경우, 화면에 따라 그래도 전체 리로드가 일어나기도 하고(그 경우
// URL 일치만 기다리면 새로고침이 끝나기 전에 통과해버릴 수 있어 load 이벤트를 먼저 기다려야 함) 값이
// 실제로 바뀌지 않아 리로드 자체가 없는 화면도 있어(예: 데이터가 한 페이지뿐인 목록), 그 경우 load를 무한 대기하게
// 된다. 그래서 같은 값을 다시 고를 때는 load 이벤트를 최대 5초만 기다리고, 안 오면 리로드가 없었던
// 것으로 보고 그냥 넘어간다(그 값은 이미 화면에 반영돼 있는 상태이므로 결과적으로 문제 없음).
export async function selectPageSize(page: Page, size: string) {
  const alreadySelected = (await pageSizeSelect(page).inputValue()) === size;
  if (alreadySelected) {
    try {
      await Promise.all([page.waitForEvent('load', { timeout: 5000 }), pageSizeSelect(page).selectOption(size)]);
    } catch {
      // 리로드가 없었다면 값은 이미 원하는 상태이므로 그대로 진행한다
    }
    return;
  }
  await Promise.all([page.waitForEvent('load'), pageSizeSelect(page).selectOption(size)]);
  await page.waitForURL((url) => url.searchParams.get('size') === size);
}

// 목록 화면 하단의 페이지네이션 영역 (모든 목록 화면이 공통으로 쓰는 구조)
export function paginationNav(page: Page) {
  return page.locator('#pagination');
}

// 페이지 번호로 이동한다. data-page 속성으로 찾기 때문에, 목표 페이지가 현재 보이는 번호 블록(1~5, 6~10, ...) 밖에
// 있어 숫자로는 안 보이고 다음/이전 블록 화살표(›/‹)로만 노출된 경우에도 동작한다 (그 화살표의 data-page 값이
// 목표 페이지와 같다). 여러 요소가 같은 data-page를 공유하는 경우(예: 1페이지에서 «/‹/1은 모두 data-page="1")는
// 어느 것을 클릭해도 결과가 같아 문제되지 않는다
export async function goToPage(page: Page, pageNumber: number) {
  const link = paginationNav(page).locator(`a.page-link[data-page="${pageNumber}"]`).first();
  await Promise.all([page.waitForURL((url) => url.searchParams.get('page') === String(pageNumber)), link.click()]);
}

// 현재 활성화(표시)된 페이지 번호
export async function currentPageNumber(page: Page): Promise<number> {
  const text = await paginationNav(page).locator('li.page-item.active a').textContent();
  return Number(text);
}

// 처음(«)/이전(‹) 이동 버튼이 비활성화 상태인지 (항상 이 순서로 렌더링됨)
// 페이지네이션은 1페이지씩이 아니라 번호 블록(1~5, 6~10, ...) 단위로 동작해서, 1페이지가 포함된
// 첫 블록 안에 있는 동안(예: 1~5페이지)은 계속 비활성 상태이며 다음 블록으로 넘어가야 활성화된다
export async function isFirstPageControlsDisabled(page: Page): Promise<boolean> {
  const items = paginationNav(page).locator('li.page-item');
  const firstClass = await items.nth(0).getAttribute('class');
  const prevClass = await items.nth(1).getAttribute('class');
  return !!firstClass?.includes('disabled') && !!prevClass?.includes('disabled');
}

// 다음(›)/마지막(») 이동 버튼이 비활성화 상태인지 (항상 이 순서로 렌더링됨)
export async function isLastPageControlsDisabled(page: Page): Promise<boolean> {
  const items = paginationNav(page).locator('li.page-item');
  const count = await items.count();
  const nextClass = await items.nth(count - 2).getAttribute('class');
  const lastClass = await items.nth(count - 1).getAttribute('class');
  return !!nextClass?.includes('disabled') && !!lastClass?.includes('disabled');
}

// 전체 페이지 수 (마지막(») 버튼의 data-page 값으로 확인). Page Size를 바꾸면 전체 건수는 그대로여도
// 이 값이 달라지므로(예: 80건일 때 size=50→2페이지, size=100→1페이지), 그 변화를 검증할 때 쓴다
export async function lastPageNumber(page: Page): Promise<number> {
  const lastLink = paginationNav(page).locator('a.page-link').last();
  const value = await lastLink.getAttribute('data-page');
  return Number(value);
}

// 목록 화면 상단의 "Total: 1,234" 라벨에서 전체 건수를 읽어온다 (검색 없이 전체 목록을 보여주는
// 화면에만 있고, 검색 조건이 있어야만 결과가 나오는 화면에는 없다).
// Page Size를 바꿔도 이 값은 그대로이므로, 사이즈 변경에 따라 전체 페이지 수/마지막 페이지 건수가
// 데이터 누락 없이 정확히 계산되는지 검증하는 기준값으로 쓴다
export async function totalCountFromLabel(page: Page): Promise<number> {
  const text = await page.locator('#content').innerText();
  const match = text.match(/Total:\s*([\d,]+)/);
  if (!match) throw new Error('"Total: N" 라벨을 찾지 못했습니다.');
  return Number(match[1].replace(/,/g, ''));
}
