import { Page, expect } from '@playwright/test';

// 관리자 계정 삭제처럼 민감한 동작은 클릭 후 비밀번호(및 경우에 따라 사유)를 다시 입력하는
// 재인증 모달이 뜬다. .env의 관리자 비밀번호로 재인증을 완료한다.
export async function reauthenticate(page: Page, options?: { reason?: string }) {
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminPassword) {
    throw new Error('ADMIN_PASSWORD 환경변수가 설정되지 않았습니다. .env 파일을 확인하세요.');
  }

  await expect(page.locator('#password')).toBeVisible({ timeout: 10000 });
  await page.locator('#password').fill(adminPassword);

  // Reason 입력란은 삭제처럼 사유가 필요한 동작에서만 나타난다
  const reasonField = page.locator('#reason');
  if (options?.reason && (await reasonField.count()) > 0) {
    await reasonField.fill(options.reason);
  }

  await page.locator('#reauthenticate-btn').click();
}

// 재인증 요구 여부는 마지막 재인증 이후 경과 시간 등 세션 상태에 따라 달라져, 같은 삭제
// 동작이라도 매번 뜨지는 않는다. 모달이 뜨는 경우에만 처리하고, 뜨지 않으면 그냥 넘어간다
export async function reauthenticateIfPrompted(page: Page, options?: { reason?: string }) {
  try {
    await page.locator('#password').waitFor({ state: 'visible', timeout: 3000 });
  } catch {
    return;
  }
  await reauthenticate(page, options);
}
