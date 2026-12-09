import * as fs from 'fs';
import { chromium } from '@playwright/test';
import { RAW_RESULTS_PATH } from './helper/report/report';
import { login } from './helper/auth/login';
import { AUTH_STATE_PATH } from './helper/auth/authState';

// 이전 실행이 비정상 종료되어 결과 파일이 남아있으면, 새 실행 결과와 섞이지 않도록 미리 지운다.
// 로그인은 전체 스위트에서 딱 1번만 수행해 그 세션(쿠키)을 저장해두고, 각 스펙 파일은
// ensureLoggedIn()으로 그 세션을 재사용한다 (풀려있으면 그때만 다시 로그인)
export default async function globalSetup() {
  if (fs.existsSync(RAW_RESULTS_PATH)) {
    fs.rmSync(RAW_RESULTS_PATH);
  }

  const browser = await chromium.launch();
  // 사설 인증서(HTTPS)를 쓰는 테스트 서버에도 붙을 수 있게 인증서 오류를 무시한다 (playwright.config.ts와 동일)
  const context = await browser.newContext({ baseURL: process.env.ADMIN_URL, ignoreHTTPSErrors: true });
  const page = await context.newPage();
  await login(page);

  fs.mkdirSync('reports', { recursive: true });
  await context.storageState({ path: AUTH_STATE_PATH });
  await browser.close();
}
