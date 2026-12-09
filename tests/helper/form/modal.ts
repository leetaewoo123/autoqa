import { Page, expect } from '@playwright/test';

// 성공 팝업 확인 버튼을 클릭해 닫는다 (드물게 팝업이 중복으로 다시 뜨는 경우가 있어 재시도한다)
export async function closeSuccessModal(page: Page) {
  const successModal = page.locator('#alert-success-modal');
  const successModalButton = successModal.locator('div.modal-footer > button');

  for (let attempt = 0; attempt < 5; attempt++) {
    // 이전 시도(attempt > 0)의 클릭이 3초 판정 시점 이후에 반영되어 이미 닫힌 경우, 재시도 없이 성공으로 처리
    // (최초 시도는 모달이 아직 뜨기 전일 수 있어 이 체크를 건너뛴다)
    if (attempt > 0 && (await successModal.isHidden())) return;
    // 전체 스위트를 오래 돌릴 때 서버 응답이 느려지면 기본 5초로는 부족할 수 있어 여유를 둔다
    await expect(successModalButton).toBeVisible({ timeout: 15000 });
    await successModalButton.click();
    try {
      await expect(successModal).toBeHidden({ timeout: 3000 });
      return;
    } catch {
      // 팝업이 다시 뜨는 경우 재시도
    }
  }
  await expect(successModal).toBeHidden();
}
