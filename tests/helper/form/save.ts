import { Page } from '@playwright/test';

// 생성/수정 폼의 저장 버튼을 누른다
export async function clickSave(page: Page) {
  await page.locator('#save-btn').click();
}
