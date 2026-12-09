import { Page, expect } from '@playwright/test';

// 로그인 폼에 입력값을 채우고 제출한다 (이미 /에 있고 로그인 폼이 떠 있다고 가정)
async function submitLoginForm(page: Page) {
  const adminUser = process.env.ADMIN_USER;
  const adminPassword = process.env.ADMIN_PASSWORD;

  if (!adminUser || !adminPassword) {
    throw new Error('ADMIN_USER 또는 ADMIN_PASSWORD 환경변수가 설정되지 않았습니다. .env 파일을 확인하세요.');
  }

  await page.locator('#admin-id').fill(adminUser);
  await page.locator('#password').fill(adminPassword);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page.locator('#login-form')).toHaveCount(0);
}

// 무조건 새로 로그인한다 (전체 스위트에서 최초 1회, globalSetup에서만 호출)
export async function login(page: Page) {
  await page.goto('/');
  await submitLoginForm(page);
}

// 세션(storageState)이 이미 로그인된 상태라고 가정하고, 혹시 풀려서 로그인 화면이 뜨는
// 경우에만 다시 로그인한다. 각 스펙 파일의 beforeAll에서 login() 대신 이걸 호출한다
export async function ensureLoggedIn(page: Page) {
  await page.goto('/');
  if ((await page.locator('#login-form').count()) > 0) {
    await submitLoginForm(page);
  }
}
