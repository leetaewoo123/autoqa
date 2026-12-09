import * as path from 'path';

// globalSetup에서 1회 로그인한 세션(쿠키)을 저장해두는 파일. playwright.config.ts의
// use.storageState가 이 파일을 읽어 모든 테스트가 이미 로그인된 상태로 시작하게 한다
export const AUTH_STATE_PATH = path.join(process.cwd(), 'reports', '.auth-state.json');
