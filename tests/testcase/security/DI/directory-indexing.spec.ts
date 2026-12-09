import { test, expect } from '@playwright/test';
import { runCase, setReportSheet, flushReport } from '../../../helper/report/report';

// 웹 취약점 - 디렉터리 인덱싱(DI) / 민감 파일 노출 점검.
// 디렉터리 경로를 요청했을 때 파일 목록이 보이거나, 소스/설정 파일이 그대로 내려오면 안 된다
setReportSheet('directory-indexing');

// 디렉터리 목록 페이지에 흔히 나오는 문구 (Apache, nginx, IIS, serve-index 등)
const LISTING_MARKERS = [/Index of \//i, /Directory listing for/i, /\[To Parent Directory\]/i, /<title>listing directory/i];

const DIRECTORIES = ['/static/', '/static', '/public/', '/demo-app/', '/tests/', '/node_modules/', '/reports/', '/.git/'];
const SENSITIVE_FILES = ['/.env', '/.env.example', '/package.json', '/demo-app/server.js', '/.git/config', '/playwright.config.ts'];

test.afterAll(async () => {
  await flushReport();
});

test.describe('디렉터리 인덱싱', () => {
  for (const dir of DIRECTORIES) {
    test(`디렉터리 목록 노출 안 됨: ${dir}`, async ({ request }) => {
      await runCase('보안(DI)', `디렉터리 요청 ${dir}`, dir, '파일 목록 미노출 (200 아님 또는 목록 문구 없음)', async () => {
        const res = await request.get(dir, { maxRedirects: 0 });
        const body = res.status() === 200 ? await res.text() : '';
        for (const marker of LISTING_MARKERS) expect(body, `${dir} 응답에 디렉터리 목록이 보임`).not.toMatch(marker);
      });
    });
  }
});

test.describe('민감 파일 노출', () => {
  for (const file of SENSITIVE_FILES) {
    test(`소스/설정 파일 미노출: ${file}`, async ({ request }) => {
      await runCase('보안(DI)', `민감 파일 요청 ${file}`, file, '200으로 내려오지 않음', async () => {
        const res = await request.get(file, { maxRedirects: 0 });
        expect(res.status(), `${file}가 그대로 노출됨`).not.toBe(200);
      });
    });
  }
});
