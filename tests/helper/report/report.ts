import * as fs from 'fs';
import * as path from 'path';
import { test } from '@playwright/test';

export interface ReportRow {
  field: string;
  caseName: string;
  value: string;
  expected: string;
  date: string;
  result: 'PASS' | 'FAIL';
  retry: number;
  // 재시도로 같은 테스트가 여러 번 기록됐을 때, 서로 다른 테스트인데 caseName이 우연히
  // 같은 경우(예: 마스킹 화면별 반복 호출)와 구분하기 위한 테스트 고유 ID
  testId: string;
}

export interface RawResultRow extends ReportRow {
  sheet: string;
  // 요약 시트용: 실행 중인 테스트의 실제 파일 경로에서 자동으로 뽑아낸다 (수동 지정 불필요)
  folder: string;
  specFile: string;
}

// tests/testcase 기준 상대 경로에서 폴더명(예: admin/product)과 파일명(예: search)을 뽑아낸다.
// setReportSheet처럼 수동으로 관리하지 않아도 폴더 구조가 바뀌면 자동으로 따라간다
// 테스트가 공용 헬퍼(예: helper/form/dateRangeCombo.ts) 안에서 test()로 정의되면 test.info().file은 헬퍼 파일을 가리킨다.
// 그래서 실제로 실행 중인 스펙 파일(titlePath의 첫 항목, testDir 기준 상대 경로)을 기준으로 폴더를 뽑는다
const TESTCASE_ROOT = path.join(process.cwd(), 'tests', 'testcase');
function resolveFolderAndFile(): { folder: string; specFile: string } {
  const info = test.info();
  const specPath = info.titlePath[0];
  const absFile = specPath?.endsWith('.spec.ts') ? path.resolve(info.project.testDir, specPath) : info.file;
  const relPath = path.relative(TESTCASE_ROOT, absFile).split(path.sep).join('/');
  const segments = relPath.split('/');
  const fileName = segments.pop() ?? absFile;
  return {
    folder: segments.join('/'),
    specFile: fileName.replace(/\.spec\.ts$/, ''),
  };
}

// 스펙 파일마다 recordResult로 쌓인 결과를 여기에 이어 쓰고, 전체 테스트가 끝난 뒤
// globalTeardown에서 한 번에 읽어 시트별로 나눈 엑셀 하나로 합친다
export const RAW_RESULTS_PATH = path.join(process.cwd(), 'reports', '.raw-results.ndjson');

// 실행 일자는 프로세스(=1회 테스트 실행) 기준으로 고정해 모든 행에 동일하게 기록
function formatDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
const runDate = formatDate(new Date());

let currentSheet = 'default';
let rows: RawResultRow[] = [];

// 이후 recordResult가 기록될 리포트의 시트 이름을 지정한다 (스펙 파일당 최상단에서 한 번 호출)
export function setReportSheet(sheet: string) {
  currentSheet = sheet;
}

export function recordResult(field: string, caseName: string, value: string, expected: string, result: 'PASS' | 'FAIL') {
  const { folder, specFile } = resolveFolderAndFile();
  // 재시도(retry) 중 몇 번째 시도인지, 그리고 어느 테스트의 시도인지(testId) 함께 기록해,
  // 나중에 "같은 테스트의 여러 시도 중 최종 결과만 남기고 재시도 횟수를 비고로 표시"할 때
  // caseName이 우연히 같은 별개의 테스트끼리 잘못 합쳐지지 않게 한다
  const retry = test.info().retry;
  const testId = test.info().testId;
  rows.push({ sheet: currentSheet, field, caseName, value, expected, date: runDate, result, folder, specFile, retry, testId });
}

// 이 스펙 파일에서 기록된 결과를 공용 결과 파일(ndjson)에 이어붙인다 (afterAll에서 호출)
export async function flushReport() {
  if (rows.length === 0) return;

  fs.mkdirSync(path.dirname(RAW_RESULTS_PATH), { recursive: true });
  const lines = rows.map((row) => JSON.stringify(row)).join('\n') + '\n';
  fs.appendFileSync(RAW_RESULTS_PATH, lines);
  rows = [];
}

// 테스트 본문을 실행하고 결과를 PASS/FAIL로 기록한다. 실패하면 기록 후 에러를 그대로 다시 던져
// Playwright에도 실패로 남긴다 (스펙마다 try/catch + recordResult를 반복하지 않기 위한 래퍼)
export async function runCase(field: string, caseName: string, value: string, expected: string, body: () => Promise<void>) {
  try {
    await body();
    recordResult(field, caseName, value, expected, 'PASS');
  } catch (e) {
    recordResult(field, caseName, value, expected, 'FAIL');
    throw e;
  }
}
