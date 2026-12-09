// 데모 Admin 앱 화면 동작 (프레임워크 없이 최소한만)
(function () {
  const $ = (sel) => document.querySelector(sel);

  // 서버가 JSON으로 넘긴 입력값을 폼에 채운다 (속성에 직접 넣지 않아 반사형 XSS 표면을 줄인다)
  const stateEl = $('#page-state');
  const state = stateEl ? JSON.parse(stateEl.textContent) : {};
  const setValue = (sel, value) => {
    const el = $(sel);
    if (!el || value === undefined || value === null) return;
    if (el.type === 'checkbox') el.checked = value === true || value === 'on';
    else el.value = String(value);
  };
  if (state.search) {
    const s = state.search;
    setValue('#product-id', s.productId);
    setValue('#product-name', s.name);
    setValue('#category', s.category);
    setValue('#price-from', s.priceFrom);
    setValue('#price-to', s.priceTo);
    setValue('#on-sale', s.onSale);
  }
  if (state.form) {
    const f = state.form;
    setValue('#product-id', f.id);
    setValue('#name', f.name);
    setValue('#category', f.category);
    setValue('#price', f.price);
    setValue('#on-sale', f.onSale);
    setValue('#description', f.description);
  }

  // 검색 영역 펼치기/접기 (버튼 하나의 문구가 Open Search / Close Search로 바뀐다)
  const panel = $('#search-collapse');
  const toggle = $('#search-toggle');
  if (panel && toggle)
    toggle.addEventListener('click', () => {
      panel.hidden = !panel.hidden;
      toggle.textContent = panel.hidden ? 'Open Search' : 'Close Search';
    });

  // Clear: 검색 조건 없이 목록을 다시 연다
  const clearBtn = $('#clear-btn');
  if (clearBtn) clearBtn.addEventListener('click', () => (location.href = '/products'));

  // Price From 값을 To로 복사
  const copyBtn = $('#price-copy-btn');
  if (copyBtn) copyBtn.addEventListener('click', () => ($('#price-to').value = $('#price-from').value));

  // 숫자 전용 입력칸: 숫자 외 문자는 입력 즉시 제거
  document.querySelectorAll('[data-digits]').forEach((el) =>
    el.addEventListener('input', () => {
      const digits = el.value.replace(/\D/g, '');
      if (digits !== el.value) el.value = digits;
    })
  );

  // Page Size 변경 시 1페이지부터 다시 조회
  const pageSize = $('#page-size');
  if (pageSize)
    pageSize.addEventListener('change', () => {
      const url = new URL(location.href);
      url.searchParams.set('size', pageSize.value);
      url.searchParams.set('page', '1');
      location.href = url.toString();
    });

  // 모달 닫기
  document.querySelectorAll('[data-close-modal]').forEach((btn) =>
    btn.addEventListener('click', () => (btn.closest('.modal').hidden = true))
  );

  // 삭제: confirm 후 비밀번호 재인증 모달을 띄운다
  const deleteBtn = $('#delete-btn');
  if (deleteBtn)
    deleteBtn.addEventListener('click', () => {
      if (!confirm('Delete this product?')) return;
      $('#reauth-modal').hidden = false;
      $('#password').focus();
    });
})();
