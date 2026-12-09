import { test, expect, Page } from '@playwright/test';
import { ensureLoggedIn } from '../../../helper/auth/login';
import { clickSave } from '../../../helper/form/save';
import { closeSuccessModal } from '../../../helper/form/modal';
import { expectMaxLengthEnforced, expectOnlyDigitsAllowed } from '../../../helper/form/input';
import { openSearchPanel, expectNoSearchResults } from '../../../helper/form/search';
import { reauthenticate, reauthenticateIfPrompted } from '../../../helper/security/reauthentication';
import {
  trackAlerts,
  expectStoredSafeFromXss,
  expectCreateSafeFromCodeInjection,
  SAVE_OUTCOME_LABEL,
  CreateFormOptions,
} from '../../../helper/security/formSecurity';
import { generateFieldValidationTestData } from '../../../helper/testData/alnumField';
import { XSS_PAYLOADS, CODE_INJECTION_PAYLOADS } from '../../../helper/testData/securityPayloads';
import { runCase, setReportSheet, flushReport } from '../../../helper/report/report';

// 상품 생성/수정/삭제 검증: 필드별 유효성 검사, 생성→수정→삭제 흐름(재인증 포함), 저장형 XSS, 코드 인젝션
setReportSheet('product-create');

test.describe.configure({ mode: 'serial' });

const ID_LENGTH = 8;
const NAME_MAX = 50;
const DESCRIPTION_MAX = 500;
const PRICE_MAX = 10000000;

let page: Page;
let firedAlerts: string[];
let existingId: string; // 중복 검사용으로 목록에서 읽어온 기존 상품 ID

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  // 삭제 시 뜨는 네이티브 confirm()은 자동으로 확인 처리한다
  page.on('dialog', (dialog) => dialog.accept());
  // 저장형 XSS 검증용: 발생한 alert를 기록만 한다 (처리는 위 핸들러가 담당)
  firedAlerts = trackAlerts(page);
  await ensureLoggedIn(page);

  await page.goto('/products');
  existingId = ((await page.locator('#content table tbody tr td:nth-child(2)').first().textContent()) ?? '').trim();
  if (!existingId) throw new Error('중복 검사에 쓸 기존 상품을 찾지 못했습니다.');
});

test.afterAll(async () => {
  await page.close();
  await flushReport();
});

test.beforeEach(async () => {
  await page.goto('/products/create');
});

// 매번 새로운 8자 영숫자 ID를 만든다 (테스트 데이터끼리 충돌하지 않도록)
const newId = () => generateFieldValidationTestData(ID_LENGTH).valid;

interface FieldCase {
  name: string;
  value: string;
  shouldFail: boolean;
}

// 필드 하나에 값을 넣고 저장했을 때 그 필드의 에러 문구가 뜨는지/안 뜨는지 확인한다.
// 성공 케이스에서도 실제로 데이터가 생성되지 않도록, 검증 대상이 아닌 다른 필수 필드 하나는 일부러 비워 둔다
// (그 필드의 에러로 저장은 막히지만, 검증 대상 필드의 에러는 뜨지 않아야 통과)
async function runFieldCase(fieldLabel: string, selector: string, errorSelector: string, c: FieldCase, fillOthers: () => Promise<void>) {
  await runCase('유효성 검사', `${fieldLabel} (${c.name})`, c.value === '' ? '(빈 값)' : c.value, c.shouldFail ? '예외 처리' : '성공 통과', async () => {
    await fillOthers();
    const field = page.locator(selector);
    if ((await field.evaluate((el) => el.tagName)) === 'SELECT') {
      await field.selectOption(c.value);
    } else {
      // 길이 초과 값도 서버 검증까지 보내기 위해 maxlength를 해제하고 입력한다
      await field.evaluate((el) => el.removeAttribute('maxlength'));
      await field.fill(c.value);
    }
    await clickSave(page);
    if (c.shouldFail) await expect(page.locator(errorSelector)).toBeVisible();
    else await expect(page.locator(errorSelector)).toHaveCount(0);
    // 어떤 경우에도 상세 페이지로 넘어가면(=생성됨) 안 된다
    await expect(page).toHaveURL(/\/products\/create$/);
  });
}

test.describe('상품 생성 - Product ID 입력값 검증', () => {
  const data = generateFieldValidationTestData(ID_LENGTH);
  // Price를 비워 두어 성공 케이스에서도 실제 생성은 막는다
  const fillOthers = async () => {
    await page.locator('#name').fill('Validation Product');
    await page.locator('#category').selectOption('ELEC');
  };
  const cases: FieldCase[] = [
    { name: '빈 값', value: data.length0, shouldFail: true },
    { name: `${ID_LENGTH - 1}자`, value: data.lengthUnder, shouldFail: true },
    { name: `${ID_LENGTH + 1}자 (서버 검증)`, value: data.lengthOver, shouldFail: true },
    { name: '공백 포함', value: data.withSpace, shouldFail: true },
    { name: '한글 포함', value: data.withKorean, shouldFail: true },
    { name: '특수문자 포함', value: data.withSpecialChar, shouldFail: true },
    { name: `${ID_LENGTH}자 영문 대소문자+숫자`, value: data.valid, shouldFail: false },
  ];
  for (const c of cases) {
    test(`Product ID (${c.name})`, async () => {
      await runFieldCase('Product ID', '#product-id', '#product-id-error', c, fillOthers);
    });
  }

  test('Product ID (중복)', async () => {
    await runFieldCase('Product ID', '#product-id', '#product-id-error', { name: '이미 존재하는 ID', value: existingId, shouldFail: true }, fillOthers);
  });

  test(`Product ID (${ID_LENGTH + 1}자 입력 차단)`, async () => {
    await runCase('유효성 검사', `Product ID (${ID_LENGTH + 1}자 입력 차단)`, `${ID_LENGTH + 1}자 입력`, `${ID_LENGTH}자까지만 입력됨`, async () => {
      await expectMaxLengthEnforced(page, '#product-id', ID_LENGTH);
    });
  });
});

test.describe('상품 생성 - Name 입력값 검증', () => {
  // Product ID를 비워 두어 성공 케이스에서도 실제 생성은 막는다
  const fillOthers = async () => {
    await page.locator('#category').selectOption('BOOK');
    await page.locator('#price').fill('1000');
  };
  const cases: FieldCase[] = [
    { name: '빈 값', value: '', shouldFail: true },
    { name: '공백만', value: '   ', shouldFail: true },
    { name: `${NAME_MAX + 1}자 (서버 검증)`, value: 'N'.repeat(NAME_MAX + 1), shouldFail: true },
    { name: `${NAME_MAX}자`, value: 'N'.repeat(NAME_MAX), shouldFail: false },
    { name: '한글/특수문자', value: '테스트 상품 (1+1) & 할인!', shouldFail: false },
  ];
  for (const c of cases) {
    test(`Name (${c.name})`, async () => {
      await runFieldCase('Name', '#name', '#name-error', c, fillOthers);
    });
  }

  test(`Name (${NAME_MAX + 1}자 입력 차단)`, async () => {
    await runCase('유효성 검사', `Name (${NAME_MAX + 1}자 입력 차단)`, `${NAME_MAX + 1}자 입력`, `${NAME_MAX}자까지만 입력됨`, async () => {
      await expectMaxLengthEnforced(page, '#name', NAME_MAX);
    });
  });
});

test.describe('상품 생성 - Category / Price / Description 입력값 검증', () => {
  test('Category (미선택)', async () => {
    await runFieldCase('Category', '#category', '#category-error', { name: '미선택', value: '', shouldFail: true }, async () => {
      await page.locator('#name').fill('Validation Product');
    });
  });

  // Product ID를 비워 두어 성공 케이스에서도 실제 생성은 막는다
  const fillOthers = async () => {
    await page.locator('#name').fill('Validation Product');
    await page.locator('#category').selectOption('FOOD');
  };
  const priceCases: FieldCase[] = [
    { name: '빈 값', value: '', shouldFail: true },
    { name: '최소값 0', value: '0', shouldFail: false },
    { name: `최대값 ${PRICE_MAX}`, value: String(PRICE_MAX), shouldFail: false },
    { name: `최대값+1 ${PRICE_MAX + 1}`, value: String(PRICE_MAX + 1), shouldFail: true },
  ];
  for (const c of priceCases) {
    test(`Price (${c.name})`, async () => {
      await runFieldCase('Price', '#price', '#price-error', c, fillOthers);
    });
  }

  test('Price (숫자 외 입력 차단)', async () => {
    await runCase('유효성 검사', 'Price (숫자 외 입력 차단)', "'!', '가', 'a', ' '", '입력되지 않음', async () => {
      await expectOnlyDigitsAllowed(page, '#price');
    });
  });

  test(`Description (${DESCRIPTION_MAX + 1}자 입력 차단)`, async () => {
    await runCase('유효성 검사', `Description (${DESCRIPTION_MAX + 1}자 입력 차단)`, `${DESCRIPTION_MAX + 1}자 입력`, `${DESCRIPTION_MAX}자까지만 입력됨`, async () => {
      await expectMaxLengthEnforced(page, '#description', DESCRIPTION_MAX);
    });
  });
});

// 생성 → 수정 → 삭제를 하나의 흐름으로 검증한다 (앞 단계가 실패하면 뒤 단계는 건너뛴다)
test.describe('상품 생성/수정/삭제', () => {
  const product = { id: '', name: 'QA Flow Product', category: 'HOME', categoryLabel: 'Home & Living', price: '12500', description: 'created by e2e test' };
  const detailValue = (label: string) => page.locator(`tr:has(th:text-is("${label}")) td`);

  test('생성', async () => {
    product.id = newId();
    await runCase('생성', '필수값 + 선택값 입력 후 저장', `${product.id} / ${product.name}`, '상세 페이지에 입력값 그대로 표시', async () => {
      await page.locator('#product-id').fill(product.id);
      await page.locator('#name').fill(product.name);
      await page.locator('#category').selectOption(product.category);
      await page.locator('#price').fill(product.price);
      await page.locator('#on-sale').check();
      await page.locator('#description').fill(product.description);
      await clickSave(page);

      await expect(page).toHaveURL(new RegExp(`/products/${product.id}$`));
      await closeSuccessModal(page);
      await expect(detailValue('Product ID')).toHaveText(product.id);
      await expect(detailValue('Name')).toHaveText(product.name);
      await expect(detailValue('Category')).toHaveText(product.categoryLabel);
      await expect(detailValue('Price')).toHaveText(product.price);
      await expect(detailValue('On Sale')).toHaveText('Y');
      await expect(page.locator('#description-view')).toHaveText(product.description);
    });
  });

  test('수정', async () => {
    test.skip(!product.id, '생성 단계 실패');
    const newName = `${product.name} (edited)`;
    await runCase('수정', 'Name / Price / On Sale 수정', `${newName} / 9900 / 할인 해제`, '상세 페이지에 수정값 반영, ID는 수정 불가', async () => {
      await page.goto(`/products/${product.id}/edit`);
      await expect(page.locator('#product-id')).toHaveAttribute('readonly', '');
      await page.locator('#name').fill(newName);
      await page.locator('#price').fill('9900');
      await page.locator('#on-sale').uncheck();
      await clickSave(page);

      await closeSuccessModal(page);
      await expect(detailValue('Name')).toHaveText(newName);
      await expect(detailValue('Price')).toHaveText('9900');
      await expect(detailValue('On Sale')).toHaveText('N');
    });
  });

  test('삭제 - 재인증 비밀번호 불일치 시 삭제되지 않음', async () => {
    test.skip(!product.id, '생성 단계 실패');
    await runCase('삭제', '재인증 비밀번호 불일치', 'wrong-password', '삭제 거부, 상세에 머무름', async () => {
      await page.goto(`/products/${product.id}`);
      await page.locator('#delete-btn').click();
      await page.locator('#password').fill('wrong-password');
      await page.locator('#reauthenticate-btn').click();
      await expect(page.locator('#reauth-error')).toBeVisible();
      await page.goto(`/products/${product.id}`);
      await expect(detailValue('Product ID')).toHaveText(product.id);
    });
  });

  test('삭제', async () => {
    test.skip(!product.id, '생성 단계 실패');
    await runCase('삭제', '재인증 후 삭제', product.id, '목록으로 이동, 검색 시 No data', async () => {
      await page.goto(`/products/${product.id}`);
      await page.locator('#delete-btn').click();
      await reauthenticate(page);
      await closeSuccessModal(page);
      await expect(page).toHaveURL(/\/products\/?$/);

      await openSearchPanel(page);
      await page.locator('#product-id').fill(product.id);
      await Promise.all([page.waitForEvent('load'), page.locator('#search-btn').click()]);
      await expectNoSearchResults(page);
    });
  });
});

// 보안 검증 공통 옵션: 페이로드를 넣을 필드 외 필수값을 채우고, 저장 후 상세에서 값을 확인한다
function securityOptions(fieldSelector: string, detail: CreateFormOptions['detail']): CreateFormOptions {
  return {
    createUrl: '/products/create',
    listUrl: '/products',
    detailUrlPattern: /\/products\/[A-Za-z0-9]{8}$/,
    fieldSelector,
    detail,
    fillRequired: async () => {
      await page.locator('#product-id').fill(newId());
      await page.locator('#name').fill('Security Test Product');
      await page.locator('#category').selectOption('ELEC');
      await page.locator('#price').fill('1000');
    },
    afterDeleteClick: () => reauthenticateIfPrompted(page),
  };
}

test.describe('상품 생성 - 보안(저장형 XSS)', () => {
  // 저장된 값이 상세/목록 화면에서 스크립트로 실행되지 않고 글자 그대로 보여야 한다. 확인 후 생성한 데이터는 삭제한다
  for (const payload of XSS_PAYLOADS) {
    test(`Name: ${payload}`, async () => {
      await runCase('보안(XSS)', 'Name 저장형 XSS', payload, '상세/목록에서 스크립트 미실행, 글자 그대로 표시', async () => {
        await expectStoredSafeFromXss(page, payload, firedAlerts, {
          ...securityOptions('#name', { label: 'Name' }),
          listSearch: { selector: '#product-name', value: payload },
        });
      });
    });

    test(`Description: ${payload}`, async () => {
      await runCase('보안(XSS)', 'Description 저장형 XSS', payload, '상세에서 스크립트 미실행, 글자 그대로 표시', async () => {
        // Description은 목록에 표시되지 않아 상세만 확인한다
        await expectStoredSafeFromXss(page, payload, firedAlerts, {
          ...securityOptions('#description', { textSelector: '#description-view' }),
          checkList: false,
        });
      });
    });
  }
});

test.describe('상품 생성 - 보안(코드 인젝션)', () => {
  // 템플릿/표현식 문법을 넣어도 서버에서 계산되지 않고 글자 그대로 저장되거나 저장이 차단돼야 한다
  for (const payload of CODE_INJECTION_PAYLOADS) {
    test(`Name: ${payload}`, async () => {
      let outcome = '';
      await runCase('보안(CI)', 'Name 코드 인젝션', payload, '코드 미실행 (문자 그대로 저장 또는 저장 차단)', async () => {
        outcome = SAVE_OUTCOME_LABEL[await expectCreateSafeFromCodeInjection(page, payload, securityOptions('#name', { label: 'Name' }))];
      });
      test.info().annotations.push({ type: '결과', description: outcome });
    });
  }
});
