import { defineConfig, devices } from '@playwright/test';
import * as dotenv from 'dotenv';
import { AUTH_STATE_PATH } from './tests/helper/auth/authState';

dotenv.config();

const ADMIN_URL = process.env.ADMIN_URL || 'http://127.0.0.1:4000';

export default defineConfig({
  testDir: './tests',
  // 대상 서버가 중복 로그인을 허용하지 않아(새 로그인 = 기존 세션 종료) 워커 1개로 순차 실행한다
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 1,
  expect: { timeout: 10000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'html',
  globalSetup: './tests/globalSetup.ts',
  globalTeardown: './tests/globalTeardown.ts',
  use: {
    baseURL: ADMIN_URL,
    // globalSetup에서 1회 로그인해 저장한 세션을 재사용한다 (스펙마다 반복 로그인하지 않음)
    storageState: AUTH_STATE_PATH,
    // 사설 인증서(HTTPS)를 쓰는 테스트 서버에도 붙을 수 있게 인증서 오류를 무시한다
    ignoreHTTPSErrors: true,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  // 테스트 대상 데모 앱을 자동으로 띄운다 (이미 떠 있으면 재사용)
  webServer: {
    command: 'node demo-app/server.js',
    url: `${ADMIN_URL}/login`,
    reuseExistingServer: !process.env.CI,
    timeout: 30000,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
