import ExcelJS from 'exceljs';
import * as fs from 'fs';
import { RAW_RESULTS_PATH, RawResultRow } from './helper/report/report';

// 실행할 때마다 이전 결과를 덮어쓰지 않도록, 파일명에 실행 시각(YYYY-MM-DD_HH-mm)을 붙인다
// (Windows 파일명에는 ':'를 쓸 수 없어 시:분 구분은 '-'로 대체한다)
function timestampedOutputPath(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}`;
  return `reports/test-results-${stamp}.xlsx`;
}

// ---- 리포트 정렬/ID 설정 (대상 프로젝트에 맞게 바꾸는 부분) ----

// 요약 시트/상세 시트 탭 순서 기준. 목록에 없는 폴더는 이 뒤에 알파벳순으로 붙는다
const FOLDER_ORDER = ['login', 'security/DI', 'admin/product', 'framework'];

function folderRank(folder: string): number {
  const idx = FOLDER_ORDER.indexOf(folder);
  return idx === -1 ? FOLDER_ORDER.length : idx;
}

// 같은 폴더 안 시트 순서: 알파벳순이 아니라 실제 사용 흐름(조회 -> 생성)에 맞춘다
const SHEET_ORDER = ['login-security', 'directory-indexing', 'product-search', 'product-create', 'pairwise'];

function sheetRank(sheet: string): number {
  const idx = SHEET_ORDER.indexOf(sheet);
  return idx === -1 ? SHEET_ORDER.length : idx;
}

// 요약 시트에서 같은 시트 안의 기능(카테고리)들을 나열하는 순서 기준
const CATEGORY_ORDER = [
  '로그인',
  '세션',
  '검색',
  '다중 검색',
  '초기화',
  'Page Size',
  '페이지네이션',
  '유효성 검사',
  '보안(CI)',
  '보안(SQLi)',
  '보안(XSS)',
  '보안(DI)',
  '생성',
  '수정',
  '삭제',
  '알고리즘',
];

function categoryRank(category: string): number {
  const idx = CATEGORY_ORDER.indexOf(category);
  return idx === -1 ? CATEGORY_ORDER.length : idx;
}

// 폴더별 테스트 ID 접두사
const FOLDER_ID_PREFIX: Record<string, string> = {
  login: 'LGN',
  'security/DI': 'SEC',
  'admin/product': 'PRD',
  framework: 'FWK',
};

// (시트::기능) 조합별 고정 테스트 ID. 별도로 관리하는 테스트 체크리스트(엑셀/위키 등)와 번호를 1:1로
// 맞춰야 할 때 여기에 고정한다. 여기 없는 조합은 testIdFor()가 같은 접두사의 최대 번호 뒤부터 자동 배정한다
const TEST_ID_MAP: Record<string, string> = {
  'product-search::검색': 'PRD-001',
  'product-search::다중 검색': 'PRD-002',
};

// 접두사별 고정 ID 최대 번호 (자동 배정 번호가 고정 번호와 겹치지 않도록 그 뒤부터 배정)
const MAX_MAPPED_NUMBER = new Map<string, number>();
for (const id of Object.values(TEST_ID_MAP)) {
  const [prefix, num] = id.split('-');
  MAX_MAPPED_NUMBER.set(prefix, Math.max(MAX_MAPPED_NUMBER.get(prefix) ?? 0, parseInt(num, 10)));
}

// 매핑에 없는 (시트, 기능) 조합은 같은 접두사의 최대 번호 뒤부터 연번으로 배정한다.
// 같은 시트의 기능들은 연속으로 호출되므로(예: 보안(SQLi) → 보안(XSS)) 서로 붙은 번호를 받는다
function testIdFor(folder: string, sheet: string, category: string, usedNumbers: Map<string, number>): string {
  const key = `${sheet}::${category}`;
  const mapped = TEST_ID_MAP[key];
  if (mapped) return mapped;
  const prefix = FOLDER_ID_PREFIX[folder] ?? folder.replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase();
  const next = Math.max(usedNumbers.get(prefix) ?? 0, MAX_MAPPED_NUMBER.get(prefix) ?? 0) + 1;
  usedNumbers.set(prefix, next);
  return `${prefix}-${String(next).padStart(3, '0')}`;
}

function testIdNumber(testId: string): number {
  return parseInt(testId.split('-')[1] ?? '0', 10);
}

// 요약 시트의 기능 이름 (여러 케이스를 고정 라벨 하나로 묶고 싶은 시트가 있으면 여기서 바꾼다)
function summaryCategory(row: DedupedRow): string {
  return row.field;
}

interface DedupedRow extends RawResultRow {
  remark: string;
}

// 같은 "테스트"가 재시도로 여러 번 기록된 경우, 가장 마지막 시도의 결과만 최종으로 남긴다
// (재시도 끝에 통과했다면 전체 결과도 PASS로 본다). 재시도가 있었다면 몇 회였는지 비고에 남긴다.
// 키는 testId(테스트 자체의 고유 ID) + caseName + field(기능/카테고리)로 잡는다: testId만 쓰면
// 테스트 하나가 반복문으로 여러 케이스를 기록하는 경우 서로 다른 케이스가 합쳐져버리고,
// caseName만 쓰면 서로 다른 테스트가 우연히 같은 caseName을 쓰는 경우 잘못 합쳐진다. field까지 포함하는 이유는 한 테스트 안에서 같은 caseName으로
// '수정'/'삭제'/'생성삭제'처럼 서로 다른 단계를 각각 별도로 기록하는 경우가 있어서(예:
// create.spec.ts의 생성→수정→삭제 흐름), field 없이는 재시도 dedup 로직이 이 서로 다른
// 단계들을 "같은 케이스의 여러 시도"로 착각해 앞쪽 것만 남기고 나머지를 지워버린다
function dedupeByCase(rows: RawResultRow[]): DedupedRow[] {
  const byKey = new Map<string, RawResultRow[]>();
  const order: string[] = [];
  for (const row of rows) {
    const key = `${row.testId}::${row.caseName}::${row.field}`;
    if (!byKey.has(key)) {
      byKey.set(key, []);
      order.push(key);
    }
    byKey.get(key)!.push(row);
  }

  return order.map((key) => {
    const attempts = byKey.get(key)!;
    const final = attempts.reduce((latest, cur) => (cur.retry > latest.retry ? cur : latest));
    const maxRetry = Math.max(...attempts.map((r) => r.retry));
    const remark = maxRetry > 0 ? `${maxRetry}회 재시도 후 ${final.result === 'PASS' ? '통과' : '실패'}` : '';
    return { ...final, remark };
  });
}

// 시트(파일) 안의 기능(카테고리)별로 묶어, 그 그룹의 테스트가 하나라도 실패하면 FAIL,
// 전부 통과하면 PASS로 표시하는 요약 시트를 맨 앞에 추가한다
function addSummarySheet(workbook: ExcelJS.Workbook, rows: DedupedRow[]) {
  interface GroupEntry {
    folder: string;
    sheet: string;
    category: string;
    count: number;
    hasFail: boolean;
  }

  const byGroup = new Map<string, GroupEntry>();
  for (const row of rows) {
    const category = summaryCategory(row);
    const key = `${row.sheet}::${category}`;
    const entry = byGroup.get(key) ?? { folder: row.folder, sheet: row.sheet, category, count: 0, hasFail: false };
    entry.count++;
    if (row.result === 'FAIL') entry.hasFail = true;
    byGroup.set(key, entry);
  }

  const summarySheet = workbook.addWorksheet('요약');
  summarySheet.columns = [
    { header: '폴더명', key: 'folder', width: 30 },
    { header: '테스트 ID', key: 'testId', width: 12 },
    { header: '시트명', key: 'sheet', width: 24 },
    { header: '기능', key: 'category', width: 18 },
    { header: '건수', key: 'count', width: 10 },
    { header: '결과', key: 'result', width: 12 },
  ];
  summarySheet.getRow(1).font = { bold: true };

  // 1단계: 기존 기준(폴더/시트/기능 순)으로 먼저 훑으면서 테스트 ID를 배정한다.
  // 고정 매핑에 없는 새 조합은 이 순서상 같은 접두사의 직전 항목 다음 번호로 자연스럽게 이어진다
  const idAssignOrder = [...byGroup.values()].sort(
    (a, b) =>
      folderRank(a.folder) - folderRank(b.folder) ||
      a.folder.localeCompare(b.folder) ||
      sheetRank(a.sheet) - sheetRank(b.sheet) ||
      a.sheet.localeCompare(b.sheet) ||
      categoryRank(a.category) - categoryRank(b.category) ||
      a.category.localeCompare(b.category)
  );
  const usedNumbers = new Map<string, number>();
  const entriesWithId = idAssignOrder.map((entry) => ({
    ...entry,
    testId: testIdFor(entry.folder, entry.sheet, entry.category, usedNumbers),
  }));

  // 2단계: 테스트 ID 번호 기준으로 정렬해 표시한다 (폴더 그룹은 유지하되, 같은 폴더 안에서는 테스트 ID 오름차순)
  const sortedEntries = entriesWithId.sort(
    (a, b) => folderRank(a.folder) - folderRank(b.folder) || a.folder.localeCompare(b.folder) || testIdNumber(a.testId) - testIdNumber(b.testId)
  );
  for (const entry of sortedEntries) {
    summarySheet.addRow({
      folder: entry.folder,
      testId: entry.testId,
      sheet: entry.sheet,
      category: entry.category,
      count: entry.count,
      result: entry.hasFail ? 'FAIL' : 'PASS',
    });
  }

  summarySheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const resultCell = row.getCell('result');
    if (resultCell.value === 'FAIL') {
      resultCell.font = { color: { argb: 'FFCC0000' }, bold: true };
    } else if (resultCell.value === 'PASS') {
      resultCell.font = { color: { argb: 'FF267326' } };
    }
  });
}

// 전체 테스트 실행이 끝난 뒤, 스펙 파일마다 남긴 결과(ndjson)를 모아
// 스펙(기능)별 시트로 나눈 엑셀 하나로 합쳐 생성한다
export default async function globalTeardown() {
  if (!fs.existsSync(RAW_RESULTS_PATH)) return;

  // 특정 스펙만 골라 돌리는 개발/디버깅용 실행에서는 매번 리포트를 만들 필요가 없다.
  // SKIP_REPORT=1로 실행하면 결과 파일만 정리하고 엑셀은 만들지 않는다
  if (process.env.SKIP_REPORT) {
    fs.rmSync(RAW_RESULTS_PATH);
    return;
  }

  const rawRows: RawResultRow[] = fs
    .readFileSync(RAW_RESULTS_PATH, 'utf-8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));

  // 재시도로 같은 케이스가 여러 번 기록됐다면 마지막 시도 결과만 남긴다
  const rows = dedupeByCase(rawRows);

  const bySheet = new Map<string, DedupedRow[]>();
  for (const row of rows) {
    if (!bySheet.has(row.sheet)) bySheet.set(row.sheet, []);
    bySheet.get(row.sheet)!.push(row);
  }

  // 상세 시트 탭도 요약과 같은 순서(FOLDER_ORDER, SHEET_ORDER)로 배치한다
  const orderedSheets = [...bySheet.entries()].sort(([, rowsA], [, rowsB]) => {
    const a = rowsA[0];
    const b = rowsB[0];
    return (
      folderRank(a.folder) - folderRank(b.folder) ||
      a.folder.localeCompare(b.folder) ||
      sheetRank(a.sheet) - sheetRank(b.sheet) ||
      a.specFile.localeCompare(b.specFile)
    );
  });

  const workbook = new ExcelJS.Workbook();
  addSummarySheet(workbook, rows);

  for (const [sheetName, sheetRows] of orderedSheets) {
    const sheet = workbook.addWorksheet(sheetName);
    sheet.columns = [
      { header: '기능', key: 'field', width: 20 },
      { header: '케이스', key: 'caseName', width: 45 },
      { header: '입력값', key: 'value', width: 30 },
      { header: '기대결과', key: 'expected', width: 15 },
      { header: '수행일자', key: 'date', width: 18 },
      { header: '실제결과', key: 'result', width: 12 },
      { header: '비고', key: 'remark', width: 25 },
    ];
    sheet.getRow(1).font = { bold: true };

    for (const row of sheetRows) {
      sheet.addRow(row);
    }

    sheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const resultCell = row.getCell('result');
      if (resultCell.value === 'FAIL') {
        resultCell.font = { color: { argb: 'FFCC0000' }, bold: true };
      } else if (resultCell.value === 'PASS') {
        resultCell.font = { color: { argb: 'FF267326' } };
      }
    });
  }

  fs.mkdirSync('reports', { recursive: true });
  await workbook.xlsx.writeFile(timestampedOutputPath());
  fs.rmSync(RAW_RESULTS_PATH);
}
