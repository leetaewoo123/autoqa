import { Page, Response, expect } from '@playwright/test';
import { clickSave } from '../form/save';
import { closeSuccessModal } from '../form/modal';
import { openSearchPanel, searchResultRows } from '../form/search';
import { CODE_INJECTION_EVALUATED } from '../testData/securityPayloads';

// 페이지에서 발생한 alert만 기록한다 (저장형 XSS 페이로드가 실행되면 alert(1)이 뜬다).
// 삭제 시 뜨는 confirm()은 각 spec의 dialog 핸들러가 accept 처리하므로, 여기서는 기록만 하고 처리하지 않는다
// (두 핸들러가 동시에 accept/dismiss하면 "already handled" 에러가 나기 때문)
export function trackAlerts(page: Page): string[] {
  const fired: string[] = [];
  page.on('dialog', (dialog) => {
    if (dialog.type() === 'alert') fired.push(dialog.message());
  });
  return fired;
}

// alert가 새로 발생하지 않았는지 확인한다 (렌더링 직후 스크립트 실행 여유를 잠깐 둔다)
async function expectNoNewAlert(page: Page, firedAlerts: string[], countBefore: number, where: string) {
  await page.waitForTimeout(300);
  expect(firedAlerts.slice(countBefore), `${where}에서 스크립트가 실행됨`).toEqual([]);
}

// 생성 폼 보안 검증(XSS/SQLi) 공통 옵션
export interface CreateFormOptions {
  createUrl: string; // 생성 페이지 URL (예: /products/create)
  listUrl: string; // 목록 페이지 URL (예: /products) - 삭제 후 이동 확인에도 사용
  detailUrlPattern: RegExp; // 저장 후 이동하는 상세 페이지 URL 패턴
  fillRequired: () => Promise<void>; // 페이로드를 넣을 필드 외 나머지 필수값 입력
  fieldSelector: string; // 페이로드를 넣을 생성 폼 필드
  // 상세 페이지에서 저장된 값을 보여주는 위치: 표의 행 제목(th) / 입력폼 필드(value) / 텍스트로 출력되는 요소(div 등)
  detail: { label: string } | { inputSelector: string } | { textSelector: string };
  afterDeleteClick?: () => Promise<void>; // 삭제 클릭 후 재인증 등 추가 절차가 필요한 화면용
}

// 상세 페이지에서 저장된 값이 입력값과 글자 하나 다르지 않게 그대로 표시되는지 확인한다
async function expectDetailShows(page: Page, detail: CreateFormOptions['detail'], value: string) {
  if ('label' in detail) {
    await expect(page.locator(`tr:has(th:text-is("${detail.label}")) td`)).toHaveText(value);
  } else if ('inputSelector' in detail) {
    await expect(page.locator(detail.inputSelector)).toHaveValue(value);
  } else {
    await expect(page.locator(detail.textSelector)).toHaveText(value);
  }
}

// 상세 페이지로 이동해 생성한 데이터를 삭제한다 (보안 검증 후 정리용)
async function deleteFromDetail(page: Page, detailUrl: string, opts: CreateFormOptions) {
  await page.goto(detailUrl);
  await page.locator('#delete-btn').click();
  if (opts.afterDeleteClick) await opts.afterDeleteClick();
  await closeSuccessModal(page);
  await expect(page).toHaveURL(new RegExp(`${opts.listUrl}/?$`));
}

export interface StoredXssOptions extends CreateFormOptions {
  // 목록 페이지에서 해당 행을 찾는 방법. 생략하면 검색 없이 첫 페이지에서 찾는다(최신순 목록)
  listSearch?: { selector: string; value: string };
  checkList?: boolean; // false면 목록 확인 생략 (목록에 표시되지 않는 필드용, 기본 true)
}

// 생성 폼 필드에 XSS 페이로드를 저장한 뒤, 값이 보여지는 상세/목록 화면에서
// 스크립트가 실행되지 않고(alert 미발생) 입력값이 글자 그대로(이스케이프되어) 표시되는지 확인한다.
// 확인이 끝나면 성공/실패와 관계없이 생성한 데이터를 반드시 삭제한다 (남겨두면 다른 사용자 화면에서 실행될 수 있음)
export async function expectStoredSafeFromXss(page: Page, payload: string, firedAlerts: string[], opts: StoredXssOptions) {
  const alertCountBefore = firedAlerts.length;
  let detailUrl: string | undefined;

  try {
    // 1) 생성 폼에 페이로드 입력 후 저장
    await page.goto(opts.createUrl);
    await opts.fillRequired();
    await page.locator(opts.fieldSelector).fill(payload);
    await clickSave(page);
    await expect(page).toHaveURL(opts.detailUrlPattern);
    detailUrl = page.url();

    // 2) 상세 페이지: alert 미발생 + 값이 페이로드 글자 그대로 표시(태그로 해석되거나 속성을 깨고 나오지 않음)
    await expectNoNewAlert(page, firedAlerts, alertCountBefore, '상세 페이지');
    await expectDetailShows(page, opts.detail, payload);

    // 3) 목록 페이지: 해당 행의 셀이 글자 그대로 표시되고 alert가 발생하지 않는지 확인
    if (opts.checkList !== false) {
      await page.goto(opts.listUrl);
      if (opts.listSearch) {
        await openSearchPanel(page);
        await page.locator(opts.listSearch.selector).fill(opts.listSearch.value);
        await Promise.all([page.waitForEvent('load'), page.locator('#search-btn').click()]);
      }
      await expect(searchResultRows(page).locator('td', { hasText: payload }).first()).toHaveText(payload);
      await expectNoNewAlert(page, firedAlerts, alertCountBefore, '목록 페이지');
    }
  } finally {
    // 4) 정리: 생성에 성공했다면 무조건 삭제
    if (detailUrl) await deleteFromDetail(page, detailUrl, opts);
  }
}

// 서버 오류(5xx 응답)와 페이지 스크립트 에러를 수집한다. SQL 문법이 깨지면 보통 500으로 드러난다.
// 반환된 stop()을 호출하면 수집을 멈춘다
export function collectServerErrors(page: Page) {
  const serverErrors: string[] = [];
  const pageErrors: string[] = [];
  const onResponse = (res: Response) => {
    if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.request().method()} ${res.url()}`);
  };
  const onPageError = (err: Error) => pageErrors.push(err.message);
  page.on('response', onResponse);
  page.on('pageerror', onPageError);
  return {
    serverErrors,
    pageErrors,
    stop: () => {
      page.off('response', onResponse);
      page.off('pageerror', onPageError);
    },
  };
}

// 생성 폼 필드에 페이로드를 넣고 저장했을 때 서버가 깨지지 않는지 확인하는 공통 흐름 (현재 코드 인젝션 검증에서 사용).
// 정상으로 보는 결과는 둘 중 하나: (1) 문자 그대로 저장됨(상세에 입력값과 똑같이 표시) (2) 유효성 검사로 저장 차단.
// 서버 오류(5xx)나 페이지 에러가 나거나, 저장은 됐는데 값이 다르게 바뀌어 있으면 실패다.
// afterStored는 저장된 경우 상세 페이지에서 추가로 확인할 내용이다.
// 저장된 경우 성공/실패와 관계없이 반드시 삭제한다. 어떤 결과였는지('stored' | 'blocked')를 반환한다
async function expectCreateStoredVerbatimOrBlocked(
  page: Page,
  payload: string,
  opts: CreateFormOptions,
  afterStored?: () => Promise<void>
): Promise<'stored' | 'blocked'> {
  const errors = collectServerErrors(page);
  let detailUrl: string | undefined;

  try {
    await page.goto(opts.createUrl);
    await opts.fillRequired();
    await page.locator(opts.fieldSelector).fill(payload);
    await clickSave(page);

    // 저장 성공이면 상세 페이지로 이동한다. 일정 시간 안에 이동하지 않으면 저장이 차단된 것으로 본다
    const stored = await page
      .waitForURL(opts.detailUrlPattern, { timeout: 5000 })
      .then(() => true)
      .catch(() => false);

    if (stored) {
      detailUrl = page.url();
      await expectDetailShows(page, opts.detail, payload);
      if (afterStored) await afterStored();
    }
    expect(errors.serverErrors, '서버 오류(5xx) 발생').toEqual([]);
    expect(errors.pageErrors, '페이지 에러 발생').toEqual([]);
    return stored ? 'stored' : 'blocked';
  } finally {
    errors.stop();
    if (detailUrl) await deleteFromDetail(page, detailUrl, opts);
  }
}

// 생성 폼 필드에 코드 인젝션 페이로드를 넣고 저장해도 서버에서 코드로 실행되지 않는지 확인한다.
// 저장됐다면 상세 페이지에 입력값이 글자 그대로 보이고, 계산 결과(코드 실행 흔적)는 어디에도 나타나지 않아야 한다
export async function expectCreateSafeFromCodeInjection(page: Page, payload: string, opts: CreateFormOptions): Promise<'stored' | 'blocked'> {
  return expectCreateStoredVerbatimOrBlocked(page, payload, opts, async () => {
    await expect(page.locator('body'), '상세 페이지에 코드 실행 결과가 나타남').not.toContainText(CODE_INJECTION_EVALUATED);
  });
}

// expectCreateSafeFromCodeInjection 결과를 사람이 읽는 문구로 바꾼다 (리포트/로그 표기용)
export const SAVE_OUTCOME_LABEL: Record<'stored' | 'blocked', string> = {
  stored: '문자 그대로 저장됨',
  blocked: '저장 차단됨',
};
