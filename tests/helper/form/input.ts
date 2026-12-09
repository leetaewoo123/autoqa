import { Page, expect } from '@playwright/test';

const NUMERIC_BLOCKED_SAMPLES = ['!', '가', 'a', ' '];

export async function expectOnlyDigitsAllowed(page: Page, selector: string) {
  for (const char of NUMERIC_BLOCKED_SAMPLES) {
    await page.locator(selector).fill('');
    await page.locator(selector).pressSequentially(char);
    await expect(page.locator(selector)).toHaveValue('');
  }
}

// maxlength 속성으로 입력 필드 자체가 초과 입력을 막는지 확인한다
export async function expectMaxLengthEnforced(page: Page, selector: string, maxLength: number) {
  await page.locator(selector).fill('A'.repeat(maxLength + 1));
  await expect(page.locator(selector)).toHaveValue('A'.repeat(maxLength));
}
