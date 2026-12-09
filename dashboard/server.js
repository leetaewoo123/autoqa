// 테스트 실행 대시보드 (로컬 전용).
// 브라우저에서 버튼을 누르면 해당 기능 폴더의 Playwright 테스트를 실행하고,
// 로그/진행률을 SSE(Server-Sent Events)로 화면에 실시간 전달한다.
//
// 실행: npm run dashboard  →  http://localhost:3100  (포트는 .env의 DASHBOARD_PORT로 변경)
//
// 주의: 대상 서버는 중복 로그인이 불가능하고, 결과 임시 파일(reports/.raw-results.ndjson)도
// 실행끼리 공유하므로 테스트는 반드시 한 번에 하나만 실행한다(동시 실행 잠금).
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
// .env의 DASHBOARD_PORT를 읽는다 (없으면 기본값)
require('dotenv').config({ path: path.join(ROOT, '.env'), quiet: true });
const TESTCASE_DIR = path.join(ROOT, 'tests', 'testcase');
const REPORTS_DIR = path.join(ROOT, 'reports');
const HTML_REPORT_DIR = path.join(ROOT, 'playwright-report');
// 3000번은 다른 도구(다른 프로젝트의 대시보드 등)와 겹치기 쉬워 기본값을 3100으로 둔다
const PORT = Number(process.env.DASHBOARD_PORT) || 3100;
const HOST = '127.0.0.1'; // 로컬 전용: 다른 PC에서는 접속할 수 없게 루프백에만 바인딩
const MAX_LOG_LINES = 3000;

// ---------- 테스트 목록 탐색 ----------

// tests/testcase 아래에서 .spec.ts가 들어있는 폴더(=기능 단위)와 그 안의 스펙 파일을 찾는다
function discoverSuites() {
  const features = [];
  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const specs = entries.filter((e) => e.isFile() && e.name.endsWith('.spec.ts')).map((e) => e.name).sort();
    if (specs.length > 0) {
      const rel = path.relative(TESTCASE_DIR, dir).split(path.sep).join('/');
      features.push({
        id: rel,
        group: rel.split('/')[0],
        name: rel.split('/').slice(1).join('/') || rel,
        path: `tests/testcase/${rel}`,
        specs: specs.map((s) => ({ name: s.replace('.spec.ts', ''), path: `tests/testcase/${rel}/${s}` })),
      });
    }
    entries.filter((e) => e.isDirectory()).forEach((e) => walk(path.join(dir, e.name)));
  }
  walk(TESTCASE_DIR);
  features.sort((a, b) => a.id.localeCompare(b.id));
  return features;
}

// 실행 요청으로 받은 경로가 실제 존재하는 기능 폴더/스펙인지 확인한다 (임의 인자 주입 방지)
function allowedTargets() {
  const set = new Set(['all']);
  discoverSuites().forEach((f) => {
    set.add(f.path);
    f.specs.forEach((s) => set.add(s.path));
  });
  return set;
}

// ---------- 실행 상태 ----------

const state = {
  running: false,
  child: null,
  targets: [],
  options: null,
  startedAt: null,
  endedAt: null,
  exitCode: null,
  stopped: false,
  progress: { total: 0, done: 0, passed: 0, failed: 0, flaky: 0, skipped: 0 },
  failures: [],
  logs: [],
};
const clients = new Set();

function publicState() {
  const { child, logs, ...rest } = state;
  return rest;
}

function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  clients.forEach((res) => res.write(msg));
}

// ANSI 색상 코드 제거 (화면 로그를 깔끔하게)
const ANSI_RE = /\u001b\[[0-9;]*[A-Za-z]/g;

function pushLog(line) {
  state.logs.push(line);
  if (state.logs.length > MAX_LOG_LINES) state.logs.shift();
  broadcast('log', line);
}

// 리포터가 출력한 "@@DASH {json}" 줄을 진행률에 반영한다
function handleDashLine(json) {
  let ev;
  try {
    ev = JSON.parse(json);
  } catch {
    return;
  }
  const p = state.progress;
  if (ev.type === 'begin') p.total = ev.total;
  if (ev.type === 'testEnd') {
    p.done += 1;
    if (ev.outcome === 'expected') p.passed += 1;
    else if (ev.outcome === 'flaky') p.flaky += 1;
    else if (ev.outcome === 'skipped') p.skipped += 1;
    else {
      p.failed += 1;
      state.failures.push(ev.title);
    }
  }
  broadcast('state', publicState());
}

// 프로세스 출력 스트림을 줄 단위로 나눠 처리한다
function lineSplitter(onLine) {
  let buf = '';
  return (chunk) => {
    buf += chunk.toString('utf8');
    const lines = buf.split(/\r?\n/);
    buf = lines.pop();
    lines.forEach(onLine);
  };
}

function onOutputLine(raw) {
  const line = raw.replace(ANSI_RE, '');
  if (line.startsWith('@@DASH ')) return handleDashLine(line.slice(7));
  // 빈 줄, npm 안내, dotenv 로딩 안내 문구는 화면 로그에서 뺀다
  if (line.trim() === '' || line.startsWith('npm notice') || /injected env \(\d+\) from/.test(line)) return;
  pushLog(line);
}

// ---------- 테스트 실행 / 중지 ----------

// targets: ['all'] 이면 전체, 아니면 선택한 기능 폴더/스펙 경로 목록(1개 이상)을 한 번의 실행으로 돌린다
function startRun(targets, { headed, report, pairwise }) {
  const isAll = targets.includes('all');
  const args = ['playwright', 'test'];
  if (!isAll) args.push(...targets);
  // list: 사람이 읽는 로그, html: 기존 HTML 리포트 유지, progressReporter: 진행률 집계
  args.push('--reporter=list,html,./dashboard/progressReporter.js');
  if (headed) args.push('--headed');

  // 엑셀 리포트는 전체 실행이거나 명시적으로 체크한 경우에만 생성한다 (프로젝트 규칙)
  const makeReport = isAll || report;
  const env = { ...process.env, FORCE_COLOR: '0', PLAYWRIGHT_HTML_OPEN: 'never' };
  if (makeReport) delete env.SKIP_REPORT;
  else env.SKIP_REPORT = '1';
  // 다중 검색 조합 방식: 첫 검증은 전체 조합, 이후 재검증은 페어와이즈 조합 (.env 값보다 화면 선택이 우선)
  env.COMBO_MODE = pairwise ? 'pairwise' : 'full';

  Object.assign(state, {
    running: true,
    targets: isAll ? ['all'] : targets,
    options: { headed: !!headed, report: makeReport, pairwise: !!pairwise },
    startedAt: Date.now(),
    endedAt: null,
    exitCode: null,
    stopped: false,
    progress: { total: 0, done: 0, passed: 0, failed: 0, flaky: 0, skipped: 0 },
    failures: [],
    logs: [],
  });
  broadcast('reset', null);
  pushLog(`> npx ${args.join(' ')}${makeReport ? '' : '   (SKIP_REPORT=1)'}${pairwise ? '   (COMBO_MODE=pairwise)' : ''}`);

  // Windows에서 npx(.cmd)를 실행하려면 shell이 필요하다. 인자는 화이트리스트 검증을 거친 값만 들어온다
  const child = spawn('npx', args, { cwd: ROOT, env, shell: true });
  state.child = child;
  child.stdout.on('data', lineSplitter(onOutputLine));
  child.stderr.on('data', lineSplitter(onOutputLine));
  child.on('close', (code) => {
    state.running = false;
    state.child = null;
    state.exitCode = code;
    state.endedAt = Date.now();
    pushLog(state.stopped ? '■ 사용자가 실행을 중지했습니다.' : `■ 실행 종료 (exit code ${code})`);
    broadcast('state', publicState());
    broadcast('reports', listReports());
  });
  broadcast('state', publicState());
}

// 실행 중인 테스트를 하위 프로세스(브라우저 포함)까지 모두 종료한다
function stopRun() {
  if (!state.running || !state.child) return;
  state.stopped = true;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(state.child.pid), '/T', '/F']);
  } else {
    state.child.kill('SIGTERM');
  }
}

// ---------- 리포트 ----------

function listReports() {
  if (!fs.existsSync(REPORTS_DIR)) return [];
  return fs
    .readdirSync(REPORTS_DIR)
    .filter((f) => f.endsWith('.xlsx'))
    .map((f) => ({ name: f, mtime: fs.statSync(path.join(REPORTS_DIR, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webm': 'video/webm',
  '.zip': 'application/zip',
  '.txt': 'text/plain; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

// baseDir 밖으로 벗어나는 경로(../ 등)는 거부하고 정적 파일을 내려준다
function serveFile(res, baseDir, relPath, extraHeaders = {}) {
  const filePath = path.resolve(baseDir, relPath);
  if (!filePath.startsWith(baseDir + path.sep) && filePath !== baseDir) return sendJson(res, 403, { error: 'forbidden' });
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return sendJson(res, 404, { error: 'not found' });
  res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream', ...extraHeaders });
  fs.createReadStream(filePath).pipe(res);
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(data || '{}'));
      } catch {
        resolve({});
      }
    });
  });
}

// ---------- HTTP 라우팅 ----------

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = decodeURIComponent(url.pathname);

  if (req.method === 'GET' && p === '/') return serveFile(res, __dirname, 'index.html');

  if (req.method === 'GET' && p === '/api/suites') return sendJson(res, 200, discoverSuites());

  if (req.method === 'GET' && p === '/api/reports') return sendJson(res, 200, listReports());

  // 실시간 이벤트 스트림: 접속 직후 현재 상태와 그동안의 로그를 먼저 보내준다
  if (req.method === 'GET' && p === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(`event: state\ndata: ${JSON.stringify(publicState())}\n\n`);
    res.write(`event: logs\ndata: ${JSON.stringify(state.logs)}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }

  if (req.method === 'POST' && p === '/api/run') {
    const body = await readBody(req);
    if (state.running) return sendJson(res, 409, { error: '이미 테스트가 실행 중입니다. 끝난 뒤 다시 실행하세요.' });
    // 단일 실행(target)과 선택 실행(targets 배열)을 모두 받는다
    const targets = [...new Set(Array.isArray(body.targets) ? body.targets : [body.target])];
    if (targets.length === 0) return sendJson(res, 400, { error: '실행할 대상을 선택하세요.' });
    const allowed = allowedTargets();
    if (!targets.every((t) => typeof t === 'string' && allowed.has(t))) return sendJson(res, 400, { error: '알 수 없는 실행 대상입니다.' });
    startRun(targets, { headed: !!body.headed, report: !!body.report, pairwise: !!body.pairwise });
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === 'POST' && p === '/api/stop') {
    stopRun();
    return sendJson(res, 200, { ok: true });
  }

  // 엑셀 리포트 다운로드 (파일명 형식 검증)
  if (req.method === 'GET' && p.startsWith('/reports/')) {
    const name = p.slice('/reports/'.length);
    if (!/^[\w.-]+\.xlsx$/.test(name)) return sendJson(res, 400, { error: 'bad name' });
    return serveFile(res, REPORTS_DIR, name, { 'Content-Disposition': `attachment; filename="${name}"` });
  }

  // Playwright HTML 리포트(정적 파일) 열람
  if (req.method === 'GET' && (p === '/html-report' || p.startsWith('/html-report/'))) {
    const rel = p.replace(/^\/html-report\/?/, '') || 'index.html';
    return serveFile(res, HTML_REPORT_DIR, rel);
  }

  sendJson(res, 404, { error: 'not found' });
});

// 대시보드를 끌 때(Ctrl+C) 실행 중인 테스트도 같이 정리한다
process.on('SIGINT', () => {
  stopRun();
  setTimeout(() => process.exit(0), 500);
});

// 포트가 이미 사용 중이면 엉뚱한 화면이 열리지 않도록 원인을 알리고 종료한다
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`포트 ${PORT}을(를) 이미 다른 프로그램이 사용 중입니다. .env에 DASHBOARD_PORT=다른번호 를 지정하세요.`);
    process.exit(1);
  }
  throw err;
});

server.listen(PORT, HOST, () => {
  console.log(`QA 테스트 대시보드: http://localhost:${PORT}  (종료: Ctrl+C)`);
});
