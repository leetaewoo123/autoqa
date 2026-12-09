import { test, expect, Page } from '@playwright/test';
import { ensureLoggedIn } from '../../../helper/auth/login';
import {
  openSearchPanel,
  searchResultRows,
  expectNoSearchResults,
  expectHasSearchResults,
  expectAllRowsHaveColumnValue,
  expectAllRowsColumnContains,
  expectRangeCopyButtonWorks,
} from '../../../helper/form/search';
import {
  pageSizeSelect,
  selectPageSize,
  goToPage,
  currentPageNumber,
  isFirstPageControlsDisabled,
  isLastPageControlsDisabled,
  lastPageNumber,
  totalCountFromLabel,
} from '../../../helper/form/pagination';
import { expectOnlyDigitsAllowed } from '../../../helper/form/input';
import {
  defineFullComboTests,
  exactTextLevels,
  likeTextLevels,
  selectLevels,
  rangeLevels,
  checkboxLevels,
  numericCompare,
} from '../../../helper/form/fullCombo';
import { trackDialogs, expectSearchSafeFromSqlInjection, expectSearchSafeFromXss } from '../../../helper/security/searchSecurity';
import { collectServerErrors } from '../../../helper/security/formSecurity';
import { SQL_INJECTION_PAYLOADS, XSS_PAYLOADS } from '../../../helper/testData/securityPayloads';
import { runCase, setReportSheet, flushReport } from '../../../helper/report/report';

// 상품 목록 화면 검색 검증: 단일 필드 검색 / 다중 검색 조합 / 초기화 / Page Size / 페이지네이션 / 보안(SQLi, XSS)
setReportSheet('product-search');

// 같은 page를 파일 전체에서 재사용하도록 순차 실행 강제
test.describe.configure({ mode: 'serial' });

interface Product {
  id: string;
  name: string;
  category: string; // select 값 (예: ELEC)
  price: number;
  onSale: boolean;
}

// 목록 열 번호(1-base)
const COL = { id: 2, name: 3, category: 4, price: 5, onSale: 6 } as const;
const NOT_EXIST = 'ZZZ_NOT_EXIST_XYZ';
const SPECIAL_CHAR_PATTERN = /[!@#$%^&*()\-_+=[\]{}|;:'",.<>/?`~]/;

let page: Page;
let firedDialogs: string[];
let universe: Product[] = []; // 화면에서 읽은 전체 상품 (하드코딩 대신 실제 데이터 기준으로 테스트)
let categoryLabels: Record<string, string> = {}; // select 값 → 화면 표시 이름
let target: Product; // 검색 대상
let other: Product; // 불일치 값으로 섞어 넣을 다른 상품
let specialCharRecord: Product; // 이름에 특수문자가 들어간 상품

// 이름 앞부분이 아니라 중간 구간만 잘라낸다 (앞부분만 자르면 "시작값%"인지 진짜 LIKE("%값%")인지 구분이 안 됨)
function middlePartial(name: string): string {
  if (name.length < 3) return name;
  return name.slice(1, Math.max(2, Math.ceil(name.length * 0.7)));
}

// 특수문자 앞뒤로 한 글자씩 포함한 짧은 부분 문자열 (앞뒤 공백은 검색 시 트림되므로 미리 뺀다)
function specialCharSubstring(name: string): string {
  return (name.match(new RegExp(`.?${SPECIAL_CHAR_PATTERN.source}.?`))?.[0] ?? name).trim();
}

async function search() {
  await Promise.all([page.waitForEvent('load'), page.locator('#search-btn').click()]);
}

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  firedDialogs = trackDialogs(page);
  await ensureLoggedIn(page);

  // 카테고리 select의 값/표시 이름 매핑을 화면에서 읽는다
  await page.goto('/products?size=100');
  await openSearchPanel(page);
  const options = await page.locator('#category option').evaluateAll((els) =>
    els.map((e) => ({ value: (e as HTMLOptionElement).value, label: e.textContent?.trim() ?? '' }))
  );
  categoryLabels = Object.fromEntries(options.filter((o) => o.value).map((o) => [o.value, o.label]));
  const valueOfLabel = (label: string) => Object.keys(categoryLabels).find((k) => categoryLabels[k] === label) ?? label;

  // 데이터가 100건 이하라 한 페이지에 전체가 담긴다
  expect(await totalCountFromLabel(page)).toBeLessThanOrEqual(100);
  for (const row of await searchResultRows(page).all()) {
    const cells = (await row.locator('td').allTextContents()).map((c) => c.trim());
    universe.push({
      id: cells[COL.id - 1],
      name: cells[COL.name - 1],
      category: valueOfLabel(cells[COL.category - 1]),
      price: Number(cells[COL.price - 1]),
      onSale: cells[COL.onSale - 1] === 'Y',
    });
  }

  // 대상: 할인 중이고 이름이 충분히 긴 상품 / 다른 상품: 카테고리·가격·이름이 모두 대상과 다른 상품
  const t = universe.find((p) => p.onSale && p.name.length >= 8 && !SPECIAL_CHAR_PATTERN.test(p.name));
  if (!t) throw new Error('검색 대상으로 쓸 상품(할인 중, 이름 8자 이상)을 찾지 못했습니다.');
  target = t;
  const o = universe.find(
    (p) => p.category !== target.category && p.price !== target.price && !p.name.toLowerCase().includes(middlePartial(target.name).toLowerCase())
  );
  if (!o) throw new Error('불일치 값으로 쓸 다른 상품을 찾지 못했습니다.');
  other = o;
  const s = universe.find((p) => SPECIAL_CHAR_PATTERN.test(p.name));
  if (!s) throw new Error('이름에 특수문자가 포함된 상품을 찾지 못했습니다.');
  specialCharRecord = s;
});

test.afterAll(async () => {
  await page.close();
  await flushReport();
});

// 매 테스트 전 목록 페이지로 재이동 후 검색 영역을 펼친다
test.beforeEach(async () => {
  await page.goto('/products');
  await openSearchPanel(page);
});

test.describe('상품 목록 - 단일 필드 검색', () => {
  test('Product ID (정확 일치)', async () => {
    await runCase('검색', 'Product ID (정확 일치)', target.id, '결과 1건, ID 일치', async () => {
      await page.locator('#product-id').fill(target.id);
      await search();
      await expectAllRowsHaveColumnValue(page, COL.id, target.id);
      await expect(searchResultRows(page)).toHaveCount(1);
    });
  });

  // Product ID는 정확 일치 검색이므로 일부만 입력하면 결과가 없어야 한다
  test('Product ID (부분 입력은 불일치)', async () => {
    const partial = target.id.slice(0, 5);
    await runCase('검색', 'Product ID (부분 입력은 불일치)', partial, 'No data available', async () => {
      await page.locator('#product-id').fill(partial);
      await search();
      await expectNoSearchResults(page);
    });
  });

  test('Product ID (공백 트림)', async () => {
    const value = `  ${target.id}  `;
    // maxlength(8) 때문에 공백을 포함한 입력이 잘리지 않도록 속성을 해제하고 입력한다
    await runCase('검색', 'Product ID (공백 트림)', value, '트림되어 정확 일치 검색됨', async () => {
      await page.locator('#product-id').evaluate((el) => el.removeAttribute('maxlength'));
      await page.locator('#product-id').fill(value);
      await search();
      await expectAllRowsHaveColumnValue(page, COL.id, target.id);
    });
  });

  test('Product ID (미존재)', async () => {
    await runCase('검색', 'Product ID (미존재)', 'ZZ999999', 'No data available', async () => {
      await page.locator('#product-id').fill('ZZ999999');
      await search();
      await expectNoSearchResults(page);
    });
  });

  test('Name (앞부분 일치)', async () => {
    const partial = target.name.slice(0, Math.ceil(target.name.length / 2));
    await runCase('검색', 'Name (앞부분 일치)', partial, '결과 존재, 부분 일치', async () => {
      await page.locator('#product-name').fill(partial);
      await search();
      await expectHasSearchResults(page);
      await expectAllRowsColumnContains(page, COL.name, partial);
    });
  });

  // 시작이 아니라 중간 부분만으로도 검색되는지 확인해 "시작값%"이 아닌 LIKE("%값%") 방식인지 검증한다
  test('Name (중간 부분 일치)', async () => {
    const partial = middlePartial(target.name);
    await runCase('검색', 'Name (중간 부분 일치)', partial, '결과 존재, 중간 부분 일치(LIKE)', async () => {
      await page.locator('#product-name').fill(partial);
      await search();
      await expectHasSearchResults(page);
      await expectAllRowsColumnContains(page, COL.name, partial);
    });
  });

  test('Name (대소문자 미구분)', async () => {
    const flipped = target.name.toUpperCase() === target.name ? target.name.toLowerCase() : target.name.toUpperCase();
    await runCase('검색', 'Name (대소문자 미구분)', flipped, '결과에 대상 상품 포함', async () => {
      await page.locator('#product-name').fill(flipped);
      await search();
      const names = (await searchResultRows(page).locator(`td:nth-child(${COL.name})`).allTextContents()).map((c) => c.trim());
      expect(names).toContain(target.name);
    });
  });

  // SQLi/XSS 검증과 별개로, 평범한 특수문자가 든 실제 데이터도 LIKE 검색에서 정확히 매칭되는지 본다
  test('Name (특수문자 포함 일치)', async () => {
    const partial = specialCharSubstring(specialCharRecord.name);
    await runCase('검색', 'Name (특수문자 포함 일치)', partial, '결과 존재, 특수문자 포함 부분 일치', async () => {
      await page.locator('#product-name').fill(partial);
      await search();
      await expectHasSearchResults(page);
      await expectAllRowsColumnContains(page, COL.name, partial);
    });
  });

  test('Name (공백 트림)', async () => {
    const partial = middlePartial(target.name).trim();
    const value = `  ${partial}  `;
    await runCase('검색', 'Name (공백 트림)', value, '트림되어 부분 일치 검색됨', async () => {
      await page.locator('#product-name').fill(value);
      await search();
      await expectHasSearchResults(page);
      await expectAllRowsColumnContains(page, COL.name, partial);
    });
  });

  test('Name (미존재)', async () => {
    await runCase('검색', 'Name (미존재)', NOT_EXIST, 'No data available', async () => {
      await page.locator('#product-name').fill(NOT_EXIST);
      await search();
      await expectNoSearchResults(page);
    });
  });

  test('Category (선택 일치)', async () => {
    const label = categoryLabels[target.category];
    await runCase('검색', 'Category (선택 일치)', label, '모든 행이 선택한 카테고리', async () => {
      await page.locator('#category').selectOption(target.category);
      await search();
      await expectAllRowsHaveColumnValue(page, COL.category, label);
    });
  });

  test('Price (범위)', async () => {
    const from = Math.max(0, target.price - 10000);
    const to = target.price + 10000;
    await runCase('검색', 'Price (범위)', `${from} ~ ${to}`, '모든 행의 가격이 범위 안', async () => {
      await page.locator('#price-from').fill(String(from));
      await page.locator('#price-to').fill(String(to));
      await search();
      const prices = (await searchResultRows(page).locator(`td:nth-child(${COL.price})`).allTextContents()).map(Number);
      expect(prices.length).toBeGreaterThan(0);
      for (const p of prices) expect(p >= from && p <= to, `${p}가 ${from}~${to} 안`).toBe(true);
    });
  });

  // From이 To보다 크면 논리적으로 해당하는 값이 없으므로 결과가 없어야 한다
  test('Price (From > To 역전)', async () => {
    await runCase('검색', 'Price (From > To 역전)', `${target.price} ~ ${target.price - 1}`, 'No data available', async () => {
      await page.locator('#price-from').fill(String(target.price));
      await page.locator('#price-to').fill(String(target.price - 1));
      await search();
      await expectNoSearchResults(page);
    });
  });

  test('Price (숫자 외 입력 차단)', async () => {
    await runCase('검색', 'Price (숫자 외 입력 차단)', "'!', '가', 'a', ' '", '입력되지 않음', async () => {
      await expectOnlyDigitsAllowed(page, '#price-from');
      await expectOnlyDigitsAllowed(page, '#price-to');
    });
  });

  test('On Sale (체크)', async () => {
    await runCase('검색', 'On Sale (체크)', '체크', '모든 행이 할인 중(Y)', async () => {
      await page.locator('#on-sale').check();
      await search();
      await expectAllRowsHaveColumnValue(page, COL.onSale, 'Y');
      expect(await totalCountFromLabel(page)).toBe(universe.filter((p) => p.onSale).length);
    });
  });
});

// 다중 검색: 필드별 값 수준(일치/불일치/부분일치/범위/체크)의 모든 조합을 자동 생성해 기대 결과를 판정한다.
// 기본은 전체 조합, COMBO_MODE=pairwise로 실행하면 페어와이즈 조합만 돌린다 (helper/form/comboMode.ts)
defineFullComboTests<Product>({
  describeTitle: '상품 목록 - 다중 검색 전체 조합',
  getPage: () => page,
  fields: [
    exactTextLevels('Product ID', '#product-id', (r) => r.id, COL.id),
    likeTextLevels('Name', '#product-name', (r) => r.name, middlePartial, COL.name),
    selectLevels('Category', '#category', (r) => r.category, (_t, o) => o.category, {
      column: COL.category,
      labelOf: (v) => categoryLabels[v] ?? v,
    }),
    rangeLevels('Price', '#price-from', '#price-to', (r) => String(r.price), COL.price, numericCompare),
    checkboxLevels('On Sale', '#on-sale', (r) => r.onSale, COL.onSale),
  ],
  targets: [{ label: '할인 상품', target: () => target, other: () => other }],
  idOf: (r) => r.id,
  idColumn: COL.id,
  universe: () => universe,
});

test.describe('상품 목록 - 초기화', () => {
  test('Clear 버튼', async () => {
    await runCase('초기화', 'Clear 버튼', '모든 검색 필드 입력 후 Clear', '필드 초기화, 조건 없는 목록', async () => {
      await page.locator('#product-id').fill(target.id);
      await page.locator('#product-name').fill(target.name);
      await page.locator('#category').selectOption(target.category);
      await page.locator('#price-from').fill('1000');
      await page.locator('#on-sale').check();
      await search();
      await openSearchPanel(page);
      await Promise.all([page.waitForEvent('load'), page.locator('#clear-btn').click()]);

      await expect(page).toHaveURL(/\/products\/?$/);
      await openSearchPanel(page);
      for (const sel of ['#product-id', '#product-name', '#category', '#price-from', '#price-to']) {
        await expect(page.locator(sel)).toHaveValue('');
      }
      await expect(page.locator('#on-sale')).not.toBeChecked();
      expect(await totalCountFromLabel(page)).toBe(universe.length);
    });
  });

  test('Price "~" 복사 버튼', async () => {
    await runCase('초기화', 'Price "~" 복사 버튼', String(target.price), 'From 값이 To로 복사됨', async () => {
      await expectRangeCopyButtonWorks(page, '#price-from', '#price-to', '#price-copy-btn', String(target.price));
    });
  });
});

test.describe('상품 목록 - Page Size', () => {
  for (const size of [10, 20, 50]) {
    test(`Page Size ${size}`, async () => {
      await runCase('Page Size', `Page Size ${size}`, String(size), `한 페이지 ${size}건, 전체 페이지 수 = ceil(전체/${size})`, async () => {
        const total = await totalCountFromLabel(page);
        await selectPageSize(page, String(size));
        await expect(pageSizeSelect(page)).toHaveValue(String(size));
        await expect(searchResultRows(page)).toHaveCount(Math.min(size, total));
        expect(await lastPageNumber(page)).toBe(Math.ceil(total / size));
        // 사이즈를 바꿔도 전체 건수는 그대로여야 한다
        expect(await totalCountFromLabel(page)).toBe(total);
      });
    });
  }
});

test.describe('상품 목록 - 페이지네이션', () => {
  test('2페이지 이동', async () => {
    await runCase('페이지네이션', '2페이지 이동', 'page=2', '2페이지 활성, 번호 11부터', async () => {
      await goToPage(page, 2);
      expect(await currentPageNumber(page)).toBe(2);
      await expect(searchResultRows(page).first().locator('td').first()).toHaveText('11');
    });
  });

  test('첫 블록에서는 처음/이전 버튼 비활성', async () => {
    await runCase('페이지네이션', '첫 블록 처음/이전 비활성', 'page=1', '«, ‹ 비활성', async () => {
      expect(await isFirstPageControlsDisabled(page)).toBe(true);
      expect(await isLastPageControlsDisabled(page)).toBe(false);
    });
  });

  // 마지막 페이지가 현재 번호 블록(1~5) 밖에 있어도 다음 블록 화살표(›)로 이동할 수 있어야 한다
  test('마지막 페이지 이동과 마지막 페이지 건수', async () => {
    await runCase('페이지네이션', '마지막 페이지 이동', '마지막 페이지', '다음/마지막 비활성, 남은 건수만 표시', async () => {
      const total = await totalCountFromLabel(page);
      const last = await lastPageNumber(page);
      await goToPage(page, last);
      expect(await currentPageNumber(page)).toBe(last);
      expect(await isLastPageControlsDisabled(page)).toBe(true);
      await expect(searchResultRows(page)).toHaveCount(total - (last - 1) * 10);
    });
  });

  test('검색 조건을 유지한 채 페이지 이동', async () => {
    await runCase('페이지네이션', '검색 조건 유지', 'On Sale 체크 + Page Size 10 + 2페이지', '2페이지도 모두 할인 상품', async () => {
      await page.locator('#on-sale').check();
      await search();
      const total = await totalCountFromLabel(page);
      test.skip(total <= 10, '할인 상품이 10건 이하라 2페이지가 없음');
      await goToPage(page, 2);
      await expectAllRowsHaveColumnValue(page, COL.onSale, 'Y');
    });
  });
});

test.describe('상품 목록 - 보안', () => {
  for (const [label, selector] of [
    ['Product ID', '#product-id'],
    ['Name', '#product-name'],
  ] as const) {
    for (const payload of SQL_INJECTION_PAYLOADS) {
      test(`${label} SQL Injection: ${payload}`, async () => {
        await runCase('보안(SQLi)', `${label} SQL Injection`, payload, '페이지 에러/서버 오류 없음', async () => {
          const errors = collectServerErrors(page);
          try {
            await expectSearchSafeFromSqlInjection(page, selector, payload);
            await page.waitForLoadState('load');
            expect(errors.serverErrors, '서버 오류(5xx) 발생').toEqual([]);
          } finally {
            errors.stop();
          }
        });
      });
    }
  }

  // Product ID는 maxlength(8)라 스크립트 페이로드가 잘려 의미가 없으므로 Name만 검증한다
  for (const payload of XSS_PAYLOADS) {
    test(`Name XSS: ${payload}`, async () => {
      await runCase('보안(XSS)', 'Name XSS', payload, '스크립트 미실행, 원문 HTML 미삽입', async () => {
        await expectSearchSafeFromXss(page, '#product-name', payload, firedDialogs);
      });
    });
  }
});
