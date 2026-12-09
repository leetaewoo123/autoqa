import { test, expect, Browser, Page } from '@playwright/test';
import { collectServerErrors } from '../../helper/security/formSecurity';
import { SQL_INJECTION_PAYLOADS } from '../../helper/testData/securityPayloads';
import { runCase, setReportSheet, flushReport } from '../../helper/report/report';

// 로그인 화면 보안 검증: 잘못된 계정 거부, SQL Injection 우회 불가, 중복 로그인 시 기존 세션 종료
setReportSheet('login-security');

test.describe.configure({ mode: 'serial' });

const ADMIN_USER = process.env.ADMIN_USER ?? '';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? '';
const WRONG_PASSWORD = 'wrong-password';

// 저장된 세션(storageState) 없이 깨끗한 브라우저 컨텍스트로 로그인 화면을 연다
async function freshLoginPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto('/login');
  return page;
}

async function submitLogin(page: Page, id: string, password: string) {
  await page.locator('#admin-id').fill(id);
  await page.locator('#password').fill(password);
  await page.getByRole('button', { name: 'Sign In' }).click();
}

// 로그인이 거부됐는지: 에러 문구가 보이고 여전히 로그인 폼에 머무른다
async function expectLoginRejected(page: Page) {
  await expect(page.locator('#login-error')).toBeVisible();
  await expect(page.locator('#login-form')).toBeVisible();
}

test.afterAll(async () => {
  await flushReport();
});

test.describe('로그인 - 계정 검증', () => {
  test('잘못된 비밀번호는 거부된다', async ({ browser }) => {
    await runCase('로그인', '잘못된 비밀번호', `${ADMIN_USER} / ${WRONG_PASSWORD}`, '로그인 거부', async () => {
      const page = await freshLoginPage(browser);
      await submitLogin(page, ADMIN_USER, WRONG_PASSWORD);
      await expectLoginRejected(page);
      await page.context().close();
    });
  });

  test('존재하지 않는 ID는 거부된다', async ({ browser }) => {
    await runCase('로그인', '미존재 ID', 'no-such-user', '로그인 거부', async () => {
      const page = await freshLoginPage(browser);
      await submitLogin(page, 'no-such-user', ADMIN_PASSWORD);
      await expectLoginRejected(page);
      await page.context().close();
    });
  });

  test('빈 값은 거부된다', async ({ browser }) => {
    await runCase('로그인', '빈 값', '(빈 값)', '로그인 거부', async () => {
      const page = await freshLoginPage(browser);
      await submitLogin(page, '', '');
      await expectLoginRejected(page);
      await page.context().close();
    });
  });

  // 비밀번호는 앞뒤 공백도 비밀번호의 일부다. 공백을 붙이면 다른 비밀번호로 취급되어야 한다
  test('비밀번호 앞뒤 공백은 트림되지 않는다', async ({ browser }) => {
    await runCase('로그인', '비밀번호 앞뒤 공백', `" ${ADMIN_PASSWORD} "`, '로그인 거부', async () => {
      const page = await freshLoginPage(browser);
      await submitLogin(page, ADMIN_USER, ` ${ADMIN_PASSWORD} `);
      await expectLoginRejected(page);
      await page.context().close();
    });
  });
});

test.describe('로그인 - SQL Injection', () => {
  for (const payload of SQL_INJECTION_PAYLOADS) {
    // ID/비밀번호 어느 쪽에 넣어도 인증이 우회되거나 서버 오류(5xx)가 나면 안 된다
    for (const target of ['ID', 'Password'] as const) {
      test(`${target}: ${payload}`, async ({ browser }) => {
        await runCase('보안(SQLi)', `${target} SQL Injection`, payload, '로그인 거부, 서버 오류 없음', async () => {
          const page = await freshLoginPage(browser);
          const errors = collectServerErrors(page);
          if (target === 'ID') await submitLogin(page, payload, payload);
          else await submitLogin(page, ADMIN_USER, payload);
          await expectLoginRejected(page);
          expect(errors.serverErrors, '서버 오류(5xx) 발생').toEqual([]);
          errors.stop();
          await page.context().close();
        });
      });
    }
  }
});

// 중복 로그인 불가 정책: 같은 계정으로 다른 곳에서 로그인하면 먼저 로그인한 세션은 끊겨야 한다.
// (이 테스트 이후 공유 세션도 끊기지만, 다른 스펙은 ensureLoggedIn()이 그때만 다시 로그인한다)
test.describe('로그인 - 중복 로그인', () => {
  test('다른 곳에서 로그인하면 기존 세션이 종료된다', async ({ browser }) => {
    await runCase('세션', '중복 로그인 시 기존 세션 종료', '브라우저 A 로그인 → 브라우저 B 로그인', 'A는 로그인 화면으로 이동', async () => {
      const first = await freshLoginPage(browser);
      await submitLogin(first, ADMIN_USER, ADMIN_PASSWORD);
      await expect(first).toHaveURL(/\/products/);

      const second = await freshLoginPage(browser);
      await submitLogin(second, ADMIN_USER, ADMIN_PASSWORD);
      await expect(second).toHaveURL(/\/products/);

      await first.goto('/products');
      await expect(first.locator('#login-form')).toBeVisible();
      await expect(first.locator('#session-expired')).toBeVisible();

      await first.context().close();
      await second.context().close();
    });
  });
});
