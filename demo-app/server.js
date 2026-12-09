// 테스트 대상 데모 Admin 앱 (상품 관리).
// 실무에서 자동화했던 사내 Admin UI와 같은 "형태"의 화면을 공개용으로 새로 만든 것이다:
//  - 로그인 (중복 로그인 불가: 새로 로그인하면 기존 세션이 끊긴다)
//  - 목록: 접히는 검색 영역, 다중 조건 검색, Page Size, 번호 블록 페이지네이션, Total 라벨
//  - 생성/상세/수정/삭제: 서버 유효성 검사, 성공 모달, 삭제 시 confirm + 비밀번호 재인증
// 데이터는 메모리에만 있고 서버를 재시작하면 초기화된다.
//
// 실행: npm run demo  →  http://127.0.0.1:4000  (계정은 .env의 ADMIN_USER / ADMIN_PASSWORD)

const express = require('express');
const crypto = require('crypto');
const path = require('path');
const { CATEGORIES, seedProducts } = require('./data');

const PORT = Number(process.env.DEMO_PORT) || 4000;
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'Admin123!';
const PAGE_SIZES = [10, 20, 50, 100];
const PAGE_BLOCK = 5; // 페이지 번호를 5개 단위 블록으로 보여준다 (1~5, 6~10, ...)

// ---------- 상태 ----------

let seq = 0;
const products = seedProducts().map((p) => ({ ...p, seq: ++seq }));
const sessions = new Map(); // token -> { flash }
let activeToken = null; // 중복 로그인 불가: 유효한 세션은 항상 하나뿐이다

// ---------- 유틸 ----------

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// <script> 안에 넣는 JSON은 <, >, &를 유니코드 이스케이프해 태그로 해석되지 않게 한다
const safeJson = (obj) => JSON.stringify(obj).replace(/[<>&]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

const categoryLabel = (value) => CATEGORIES.find((c) => c.value === value)?.label ?? value;

function parseCookies(header = '') {
  return Object.fromEntries(
    header
      .split(';')
      .map((p) => p.trim().split('='))
      .filter(([k]) => k)
      .map(([k, ...v]) => [k, decodeURIComponent(v.join('='))])
  );
}

function currentSession(req) {
  const token = parseCookies(req.headers.cookie).sid;
  return token && token === activeToken ? sessions.get(token) : null;
}

function setFlash(req, message) {
  const s = currentSession(req);
  if (s) s.flash = message;
}

function takeFlash(req) {
  const s = currentSession(req);
  const msg = s?.flash;
  if (s) s.flash = null;
  return msg;
}

// ---------- 레이아웃 ----------

function layout({ title, body, flash, state, authed = true }) {
  const nav = authed
    ? `<nav class="topbar"><a class="brand" href="/products">Demo Admin</a>
         <form method="post" action="/logout"><button id="logout-btn" class="btn btn-link" type="submit">Sign Out</button></form></nav>`
    : '';
  const modal = flash
    ? `<div id="alert-success-modal" class="modal" role="dialog">
         <div class="modal-box"><div class="modal-body">${esc(flash)}</div>
         <div class="modal-footer"><button type="button" class="btn btn-primary" data-close-modal>OK</button></div></div></div>`
    : '';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(title)} | Demo Admin</title>
<link rel="stylesheet" href="/static/app.css"></head>
<body>${nav}<main id="content">${body}</main>${modal}
${state ? `<script id="page-state" type="application/json">${safeJson(state)}</script>` : ''}
<script src="/static/app.js"></script></body></html>`;
}

// ---------- 로그인 ----------

function loginPage({ error, expired } = {}) {
  return layout({
    title: 'Sign In',
    authed: false,
    body: `<div class="login-card"><h1>Demo Admin</h1>
      ${expired ? '<div id="session-expired" class="alert alert-warning">Your session has ended because this account signed in elsewhere.</div>' : ''}
      ${error ? `<div id="login-error" class="alert alert-danger">${esc(error)}</div>` : ''}
      <form id="login-form" method="post" action="/login" autocomplete="off">
        <label for="admin-id">ID</label><input id="admin-id" name="adminId" type="text" maxlength="30">
        <label for="password">Password</label><input id="password" name="password" type="password" maxlength="64">
        <button class="btn btn-primary" type="submit">Sign In</button>
      </form></div>`,
  });
}

// ---------- 목록 ----------

const SEARCH_KEYS = ['productId', 'name', 'category', 'priceFrom', 'priceTo', 'onSale'];

function readSearch(query) {
  const s = {};
  for (const key of SEARCH_KEYS) s[key] = typeof query[key] === 'string' ? query[key].trim() : '';
  return s;
}

// 검색 조건: Product ID 정확 일치 / Name 부분 일치(대소문자 무시) / Category 일치 / Price 범위 / On Sale 체크
function filterProducts(s) {
  const isNum = (v) => /^\d+$/.test(v);
  return products.filter(
    (p) =>
      (!s.productId || p.id === s.productId) &&
      (!s.name || p.name.toLowerCase().includes(s.name.toLowerCase())) &&
      (!s.category || p.category === s.category) &&
      (!isNum(s.priceFrom) || p.price >= Number(s.priceFrom)) &&
      (!isNum(s.priceTo) || p.price <= Number(s.priceTo)) &&
      (!s.onSale || p.onSale)
  );
}

function pageHref(query, page) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (typeof v === 'string' && v !== '' && k !== 'page') params.set(k, v);
  params.set('page', String(page));
  return `/products?${params}`;
}

function pagination(query, page, lastPage) {
  const blockStart = Math.floor((page - 1) / PAGE_BLOCK) * PAGE_BLOCK + 1;
  const blockEnd = Math.min(blockStart + PAGE_BLOCK - 1, lastPage);
  const inFirstBlock = blockStart === 1;
  const inLastBlock = blockEnd === lastPage;
  const item = (label, target, { disabled = false, active = false } = {}) =>
    `<li class="page-item${disabled ? ' disabled' : ''}${active ? ' active' : ''}"><a class="page-link" data-page="${target}" href="${esc(pageHref(query, target))}">${label}</a></li>`;
  const items = [
    item('&laquo;', 1, { disabled: inFirstBlock }),
    item('&lsaquo;', inFirstBlock ? 1 : blockStart - 1, { disabled: inFirstBlock }),
  ];
  for (let n = blockStart; n <= blockEnd; n++) items.push(item(String(n), n, { active: n === page }));
  items.push(item('&rsaquo;', inLastBlock ? lastPage : blockEnd + 1, { disabled: inLastBlock }));
  items.push(item('&raquo;', lastPage, { disabled: inLastBlock }));
  return `<ul id="pagination" class="pagination">${items.join('')}</ul>`;
}

function listPage(req) {
  const s = readSearch(req.query);
  const size = PAGE_SIZES.includes(Number(req.query.size)) ? Number(req.query.size) : 10;
  const matched = filterProducts(s).sort((a, b) => b.seq - a.seq); // 최신 등록 순
  const lastPage = Math.max(1, Math.ceil(matched.length / size));
  const page = Math.min(Math.max(1, Number(req.query.page) || 1), lastPage);
  const rows = matched.slice((page - 1) * size, page * size);
  const searching = SEARCH_KEYS.some((k) => s[k] !== '');

  const tbody = rows.length
    ? rows
        .map(
          (p, i) => `<tr><td>${(page - 1) * size + i + 1}</td><td><a href="/products/${encodeURIComponent(p.id)}">${esc(p.id)}</a></td>
            <td>${esc(p.name)}</td><td>${esc(categoryLabel(p.category))}</td><td>${p.price}</td><td>${p.onSale ? 'Y' : ''}</td><td>${esc(p.createdAt)}</td></tr>`
        )
        .join('')
    : '<tr><td colspan="7" class="empty">No data available</td></tr>';

  const categoryOptions = ['<option value="">All</option>', ...CATEGORIES.map((c) => `<option value="${c.value}">${esc(c.label)}</option>`)].join('');

  // 검색 입력값은 HTML 속성(value)에 직접 넣지 않고 JSON으로 넘겨 스크립트가 채운다 (반사형 XSS 표면 최소화)
  const body = `
    <div class="page-header"><h2>Products</h2><a id="create-btn" class="btn btn-primary" href="/products/create">+ New Product</a></div>
    <div class="search-box">
      <div class="search-toggle">
        <button type="button" id="search-toggle" class="btn btn-link">${searching ? 'Close Search' : 'Open Search'}</button>
      </div>
      <form id="search-collapse" method="get" action="/products"${searching ? '' : ' hidden'}>
        <div class="grid">
          <label>Product ID<input id="product-id" name="productId" maxlength="8"></label>
          <label>Name<input id="product-name" name="name" maxlength="50"></label>
          <label>Category<select id="category" name="category">${categoryOptions}</select></label>
          <label>Price
            <span class="range"><input id="price-from" name="priceFrom" maxlength="8" data-digits>
            <button type="button" id="price-copy-btn" class="btn btn-sm" title="Copy From to To">~</button>
            <input id="price-to" name="priceTo" maxlength="8" data-digits></span></label>
          <label class="check"><input id="on-sale" name="onSale" type="checkbox" value="on"> On Sale only</label>
        </div>
        <input type="hidden" name="size" value="${size}">
        <div class="actions"><button type="button" id="clear-btn" class="btn">Clear</button><button id="search-btn" class="btn btn-primary" type="submit">Search</button></div>
      </form>
    </div>
    <div class="list-header"><span id="total-count">Total: ${matched.length.toLocaleString('en-US')}</span>
      <label>Page Size <select id="page-size">${PAGE_SIZES.map((n) => `<option value="${n}"${n === size ? ' selected' : ''}>${n}</option>`).join('')}</select></label></div>
    <table class="table"><thead><tr><th>No</th><th>Product ID</th><th>Name</th><th>Category</th><th>Price</th><th>On Sale</th><th>Created</th></tr></thead>
      <tbody>${tbody}</tbody></table>
    ${pagination(req.query, page, lastPage)}`;

  return layout({ title: 'Products', body, flash: takeFlash(req), state: { search: s } });
}

// ---------- 생성/수정 ----------

function validate(input, { isEdit } = {}) {
  const errors = {};
  if (!isEdit) {
    if (!input.id) errors.id = 'Product ID is required.';
    else if (!/^[A-Za-z0-9]{8}$/.test(input.id)) errors.id = 'Product ID must be exactly 8 letters or digits.';
    else if (products.some((p) => p.id === input.id)) errors.id = 'Product ID already exists.';
  }
  if (!input.name.trim()) errors.name = 'Name is required.';
  else if (input.name.length > 50) errors.name = 'Name must be 50 characters or fewer.';
  if (!CATEGORIES.some((c) => c.value === input.category)) errors.category = 'Select a category.';
  if (!input.price) errors.price = 'Price is required.';
  else if (!/^\d+$/.test(input.price)) errors.price = 'Price must be a number.';
  else if (Number(input.price) > 10000000) errors.price = 'Price must be 10,000,000 or less.';
  if (input.description.length > 500) errors.description = 'Description must be 500 characters or fewer.';
  return errors;
}

function readForm(body) {
  const str = (v) => (typeof v === 'string' ? v : '');
  return {
    id: str(body.productId),
    name: str(body.name),
    category: str(body.category),
    price: str(body.price),
    onSale: body.onSale === 'on',
    description: str(body.description),
  };
}

function formPage({ mode, values = {}, errors = {}, req }) {
  const isEdit = mode === 'edit';
  const field = (key, label, control) =>
    `<div class="field"><label>${label}</label>${control}
      ${errors[key] ? `<div class="invalid-feedback" id="${key === 'id' ? 'product-id' : key}-error">${esc(errors[key])}</div>` : ''}</div>`;
  const categoryOptions = ['<option value="">Select</option>', ...CATEGORIES.map((c) => `<option value="${c.value}">${esc(c.label)}</option>`)].join('');
  const action = isEdit ? `/products/${encodeURIComponent(values.id)}/edit` : '/products/create';
  const body = `
    <div class="page-header"><h2>${isEdit ? 'Edit Product' : 'New Product'}</h2></div>
    <form id="create-form" class="card" method="post" action="${esc(action)}" novalidate>
      ${field('id', 'Product ID *', `<input id="product-id" name="productId" maxlength="8"${isEdit ? ' readonly' : ''}>`)}
      ${field('name', 'Name *', '<input id="name" name="name" maxlength="50">')}
      ${field('category', 'Category *', `<select id="category" name="category">${categoryOptions}</select>`)}
      ${field('price', 'Price *', '<input id="price" name="price" maxlength="8" data-digits>')}
      <div class="field"><label class="check"><input id="on-sale" name="onSale" type="checkbox" value="on"> On Sale</label></div>
      ${field('description', 'Description', '<textarea id="description" name="description" maxlength="500" rows="4"></textarea>')}
      <div class="actions"><a class="btn" href="/products">Cancel</a><button id="save-btn" class="btn btn-primary" type="submit">Save</button></div>
    </form>`;
  // 사용자가 입력했던 값은 JSON으로 넘겨 스크립트가 다시 채운다 (검증 실패 시 입력값 유지)
  return layout({ title: isEdit ? 'Edit Product' : 'New Product', body, flash: takeFlash(req), state: { form: values } });
}

function detailPage(req, p, reauthError) {
  const row = (label, value) => `<tr><th>${label}</th><td>${esc(value)}</td></tr>`;
  const body = `
    <div class="page-header"><h2>Product Detail</h2>
      <div><a id="edit-btn" class="btn" href="/products/${encodeURIComponent(p.id)}/edit">Edit</a>
      <button id="delete-btn" class="btn btn-danger" type="button">Delete</button></div></div>
    <table class="table detail">
      ${row('Product ID', p.id)}${row('Name', p.name)}${row('Category', categoryLabel(p.category))}
      ${row('Price', p.price)}${row('On Sale', p.onSale ? 'Y' : 'N')}<tr><th>Description</th><td><div id="description-view">${esc(p.description)}</div></td></tr>
      ${row('Created', p.createdAt)}
    </table>
    <div id="reauth-modal" class="modal"${reauthError ? '' : ' hidden'}>
      <form class="modal-box" method="post" action="/products/${encodeURIComponent(p.id)}/delete">
        <div class="modal-body"><h3>Re-authentication</h3><p>Enter your password to delete this product.</p>
          ${reauthError ? `<div id="reauth-error" class="alert alert-danger">${esc(reauthError)}</div>` : ''}
          <input id="password" name="password" type="password" maxlength="64"></div>
        <div class="modal-footer"><button type="button" class="btn" data-close-modal>Cancel</button>
          <button id="reauthenticate-btn" class="btn btn-danger" type="submit">Confirm</button></div>
      </form></div>`;
  return layout({ title: p.name, body, flash: takeFlash(req) });
}

// ---------- 라우팅 ----------

const app = express();
app.disable('x-powered-by');
app.use(express.urlencoded({ extended: false, limit: '20kb' }));
app.use((_req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  next();
});
// 정적 파일: 디렉터리 요청에는 목록을 보여주지 않고 404를 낸다 (디렉터리 인덱싱 방지)
app.use('/static', express.static(path.join(__dirname, 'public'), { index: false, redirect: false }));

app.get(['/', '/login'], (req, res) => {
  if (currentSession(req)) return res.redirect('/products');
  const hadCookie = !!parseCookies(req.headers.cookie).sid;
  res.send(loginPage({ expired: hadCookie }));
});

app.post('/login', (req, res) => {
  const id = typeof req.body.adminId === 'string' ? req.body.adminId : '';
  const pw = typeof req.body.password === 'string' ? req.body.password : '';
  if (id !== ADMIN_USER || pw !== ADMIN_PASSWORD) {
    return res.status(200).send(loginPage({ error: 'Invalid ID or password.' }));
  }
  // 중복 로그인 불가: 새 세션을 만들면서 이전 세션은 무효화한다
  if (activeToken) sessions.delete(activeToken);
  activeToken = crypto.randomBytes(24).toString('hex');
  sessions.set(activeToken, { flash: null });
  res.set('Set-Cookie', `sid=${activeToken}; Path=/; HttpOnly; SameSite=Lax`);
  res.redirect('/products');
});

app.post('/logout', (req, res) => {
  if (currentSession(req)) {
    sessions.delete(activeToken);
    activeToken = null;
  }
  res.set('Set-Cookie', 'sid=; Path=/; Max-Age=0');
  res.redirect('/');
});

// 이 아래는 로그인한 세션만 접근할 수 있다
app.use('/products', (req, res, next) => (currentSession(req) ? next() : res.redirect('/')));

app.get('/products', (req, res) => res.send(listPage(req)));

app.get('/products/create', (req, res) => res.send(formPage({ mode: 'create', req })));

app.post('/products/create', (req, res) => {
  const input = readForm(req.body);
  const errors = validate(input);
  if (Object.keys(errors).length) return res.status(422).send(formPage({ mode: 'create', values: input, errors, req }));
  products.push({ ...input, price: Number(input.price), createdAt: new Date().toISOString().slice(0, 10), seq: ++seq });
  setFlash(req, 'Saved successfully.');
  res.redirect(`/products/${encodeURIComponent(input.id)}`);
});

const findProduct = (id) => products.find((p) => p.id === id);

app.get('/products/:id', (req, res) => {
  const p = findProduct(req.params.id);
  if (!p) return res.status(404).send(layout({ title: 'Not Found', body: '<h2>Product not found</h2>' }));
  res.send(detailPage(req, p));
});

app.get('/products/:id/edit', (req, res) => {
  const p = findProduct(req.params.id);
  if (!p) return res.status(404).send(layout({ title: 'Not Found', body: '<h2>Product not found</h2>' }));
  res.send(formPage({ mode: 'edit', values: { ...p, price: String(p.price) }, req }));
});

app.post('/products/:id/edit', (req, res) => {
  const p = findProduct(req.params.id);
  if (!p) return res.status(404).send(layout({ title: 'Not Found', body: '<h2>Product not found</h2>' }));
  const input = { ...readForm(req.body), id: p.id };
  const errors = validate(input, { isEdit: true });
  if (Object.keys(errors).length) return res.status(422).send(formPage({ mode: 'edit', values: input, errors, req }));
  Object.assign(p, { name: input.name, category: input.category, price: Number(input.price), onSale: input.onSale, description: input.description });
  setFlash(req, 'Updated successfully.');
  res.redirect(`/products/${encodeURIComponent(p.id)}`);
});

// 삭제는 비밀번호 재인증을 거쳐야 한다
app.post('/products/:id/delete', (req, res) => {
  const p = findProduct(req.params.id);
  if (!p) return res.status(404).send(layout({ title: 'Not Found', body: '<h2>Product not found</h2>' }));
  if (req.body.password !== ADMIN_PASSWORD) return res.status(403).send(detailPage(req, p, 'Password does not match.'));
  products.splice(products.indexOf(p), 1);
  setFlash(req, 'Deleted successfully.');
  res.redirect('/products');
});

app.use((_req, res) => res.status(404).send('<!DOCTYPE html><title>404</title><h1>Not Found</h1>'));

// 예상치 못한 오류는 스택을 노출하지 않고 500만 응답한다
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).send('<!DOCTYPE html><title>500</title><h1>Internal Server Error</h1>');
});

app.listen(PORT, '127.0.0.1', () => console.log(`Demo Admin: http://127.0.0.1:${PORT}`));
