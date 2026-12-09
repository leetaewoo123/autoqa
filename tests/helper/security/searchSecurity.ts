import { Page, expect } from '@playwright/test';

// 페이지의 dialog(alert 등) 발생을 추적한다. XSS 페이로드가 실제로 실행되면 여기에 기록된다.
// beforeAll 등에서 한 번만 호출해 반환된 배열을 파일 전체에서 재사용한다.
export function trackDialogs(page: Page): string[] {
  const fired: string[] = [];
  page.on('dialog', (dialog) => {
    fired.push(dialog.message());
    dialog.dismiss();
  });
  return fired;
}

// 검색 필드에 SQL Injection 페이로드를 넣고 검색해도 페이지 에러(크래시) 없이 안전하게 처리되는지 확인한다
export async function expectSearchSafeFromSqlInjection(
  page: Page,
  fieldSelector: string,
  payload: string,
  searchBtnSelector = '#search-btn'
) {
  const pageErrors: string[] = [];
  const onPageError = (err: Error) => pageErrors.push(err.message);
  page.on('pageerror', onPageError);

  try {
    await page.locator(fieldSelector).fill(payload);
    await page.locator(searchBtnSelector).click();
    await page.waitForTimeout(300);
    expect(pageErrors).toEqual([]);
  } finally {
    page.off('pageerror', onPageError);
  }
}

// 검색 필드에 XSS 스크립트를 넣고 검색해도 스크립트가 실행되지 않고(dialog 미발생),
// 입력값이 원시 HTML로 DOM에 삽입되지 않는지(이스케이프 여부) 확인한다
export async function expectSearchSafeFromXss(
  page: Page,
  fieldSelector: string,
  payload: string,
  firedDialogs: string[],
  searchBtnSelector = '#search-btn'
) {
  const dialogCountBefore = firedDialogs.length;

  await page.locator(fieldSelector).fill(payload);
  await Promise.all([page.waitForEvent('load'), page.locator(searchBtnSelector).click()]);
  // 새로고침 직후 dialog 발생 여부를 안정적으로 확인하기 위해 약간의 유예를 둔다
  await page.waitForTimeout(300);

  expect(firedDialogs.length).toBe(dialogCountBefore);
  const rawScriptInDom = await page.evaluate((p) => document.body?.innerHTML.includes(p) ?? false, payload);
  expect(rawScriptInDom).toBe(false);
}
