# playwright-admin-qa

Admin 웹 UI를 위한 **Playwright E2E 테스트 프레임워크**입니다.
실무에서 사내 Admin 웹의 회귀 테스트를 자동화하며 만든 구조를, 공개용으로 일반화하고
직접 만든 **데모 Admin 앱**을 대상으로 다시 구성했습니다. `clone → install → test` 만으로 바로 실행됩니다.

![CI](https://github.com/leetaewoo123/playwright-admin-qa/actions/workflows/e2e.yml/badge.svg)

| 항목 | 내용 |
|---|---|
| 언어 / 도구 | TypeScript, Playwright, Node.js, ExcelJS, GitHub Actions |
| 테스트 수 | 450건 (다중 검색 전체 조합 347건 포함) · 전체 실행 약 1분 40초 |
| 핵심 기능 | 다중 검색 **전체 조합 자동 생성 + 페어와이즈 축소**, 보안 점검(SQLi/XSS/CI/DI), 엑셀 리포트, 실행 대시보드 |

![대시보드](docs/images/dashboard.png)

---

## 왜 만들었나

Admin 화면 QA에서 시간이 가장 많이 드는 곳은 **검색 조건 조합**과 **반복 회귀 테스트**였습니다.

- 검색 필드가 5개만 돼도 "일치 / 불일치 / 부분 일치 / 미입력"을 섞은 조합은 수백 개가 되어 손으로 다 볼 수 없습니다.
- 화면마다 결과를 엑셀 체크리스트로 정리해 공유해야 했습니다.
- 대상 서버가 **중복 로그인을 허용하지 않아**(새 로그인 = 기존 세션 종료) 병렬 실행이나 테스트마다 로그인하는 방식이 불가능했습니다.

이 세 가지를 해결하는 방향으로 프레임워크를 설계했습니다.

## 주요 기능

### 1. 다중 검색 조합 자동 생성 + 기대 결과 자동 판정
필드마다 "값 수준"만 선언하면, 미입력까지 포함한 모든 조합을 테스트로 등록하고 **기대 결과를 스스로 계산**합니다.

```ts
defineFullComboTests<Product>({
  describeTitle: '상품 목록 - 다중 검색 전체 조합',
  fields: [
    exactTextLevels('Product ID', '#product-id', (r) => r.id, COL.id),            // 일치 / 불일치
    likeTextLevels('Name', '#product-name', (r) => r.name, middlePartial, COL.name), // 완전 / 부분 / 불일치
    selectLevels('Category', '#category', (r) => r.category, (_t, o) => o.category),
    rangeLevels('Price', '#price-from', '#price-to', (r) => String(r.price), COL.price, numericCompare),
    checkboxLevels('On Sale', '#on-sale', (r) => r.onSale, COL.onSale),
  ],
  universe: () => universe, // 화면에서 읽은 전체 데이터 → 조건을 만족하는 레코드 집합을 계산해 결과와 정확히 비교
  ...
});
```

- 각 값 수준은 `matches(record)`를 알고 있어서, 화면에서 읽은 전체 데이터(`universe`)에 조건을 적용해 **나와야 하는 결과 집합**을 계산하고 실제 검색 결과와 비교합니다.
  "결과가 있다/없다"만이 아니라 **정확히 어떤 행이 나와야 하는지**까지 검증합니다.
- 데이터는 하드코딩하지 않고 실행 시점에 화면에서 읽어 대상을 고릅니다. 그래서 환경이 바뀌어도 깨지지 않습니다.

### 2. 페어와이즈(2-way) 조합으로 재검증 시간 단축
첫 검증은 전체 조합, 이후 회귀 테스트는 **모든 값 쌍을 최소 한 번씩 덮는 조합**만 실행합니다.

| 모드 | 상품 검색 다중 조합 수 | 실행 |
|---|---|---|
| 전체 조합 (기본) | 347 | `npm test` |
| 페어와이즈 | 21 (**약 94% 감소**) | `npm run test:pairwise` |

- 그리디 알고리즘이며 결정적입니다. 같은 입력이면 항상 같은 조합을 고릅니다 ([comboMode.ts](tests/helper/form/comboMode.ts)).
- 페어와이즈로 고른 케이스도 **전체 조합 때의 번호를 그대로 유지**해서 두 모드의 결과를 번호로 맞춰볼 수 있습니다.
- 알고리즘이 이 약속을 지키는지 [pairwise.spec.ts](tests/testcase/framework/pairwise.spec.ts)로 **프레임워크 자체도 테스트**합니다.

### 3. 보안 점검 (웹 취약점 기본 항목)
| 항목 | 검증 내용 |
|---|---|
| SQL Injection | 로그인/검색 필드에 페이로드를 넣어도 인증 우회, 5xx, 페이지 에러 없음 |
| 반사형 XSS | 검색어가 스크립트로 실행되지 않고, 원문 HTML로 DOM에 삽입되지 않음 |
| 저장형 XSS | 저장 후 **상세·목록 양쪽**에서 alert 미발생 + 글자 그대로 표시. 확인 후 생성 데이터는 **무조건 삭제** |
| 코드 인젝션 | `{{1337*7331}}` 같은 템플릿 문법이 서버에서 계산되지 않음 (계산 결과 `9801547`이 화면에 없음) |
| 디렉터리 인덱싱 | 디렉터리 목록 노출 없음, `.env`·소스 파일 미노출 |

### 4. 중복 로그인이 불가능한 환경에서의 인증 전략
- `globalSetup`에서 **딱 한 번 로그인**해 세션을 저장하고 모든 스펙이 재사용합니다.
- 세션이 끊긴 경우(예: 중복 로그인 테스트 이후)에만 `ensureLoggedIn()`이 다시 로그인합니다.
- 워커 1개로 순차 실행하고, 스펙 파일 안에서는 page 하나를 재사용합니다 (`mode: 'serial'`).

### 5. 엑셀 리포트
테스트마다 `runCase(기능, 케이스, 입력값, 기대결과, 본문)`으로 결과를 남기면, 실행이 끝난 뒤 엑셀 하나로 합칩니다.

- **요약 시트**: 폴더 / 테스트 ID / 기능 / 건수 / PASS·FAIL
- **스펙별 상세 시트**: 케이스 / 입력값 / 기대결과 / 실제결과 / 비고
- 재시도로 같은 케이스가 여러 번 기록되면 **마지막 시도만 남기고** "1회 재시도 후 통과"처럼 비고에 표시합니다.
- 테스트 ID는 외부 체크리스트 번호에 고정할 수도 있고, 고정하지 않은 항목은 자동으로 이어서 번호를 매깁니다.

```
폴더명         | 테스트 ID | 시트명          | 기능         | 건수 | 결과
login          | LGN-001   | login-security  | 로그인       | 4    | PASS
login          | LGN-002   | login-security  | 세션         | 1    | PASS
admin/product  | PRD-002   | product-search  | 다중 검색    | 347  | PASS
admin/product  | PRD-010   | product-create  | 보안(XSS)    | 6    | PASS
...
```

### 6. 실행 대시보드
QA 담당자가 터미널 없이 브라우저에서 원하는 기능만 골라 실행할 수 있는 로컬 대시보드입니다 (`npm run dashboard`).

- 기능 폴더/스펙 선택 실행, SSE 기반 **실시간 로그·진행률**, 중지 버튼
- 화면 표시 / 엑셀 리포트 / 페어와이즈 토글
- 동시 실행 잠금, 실행 대상 화이트리스트 검증, 루프백(127.0.0.1)만 바인딩

## 프로젝트 구조

```
├─ demo-app/                 # 테스트 대상 데모 Admin 앱 (Express, 인메모리 데이터)
├─ dashboard/                # 로컬 실행 대시보드 (Node http + SSE, 의존성 없음)
├─ tests/
│  ├─ globalSetup.ts         # 1회 로그인 → 세션 저장
│  ├─ globalTeardown.ts      # 결과 취합 → 엑셀 리포트 생성
│  ├─ helper/                # 화면과 무관한 재사용 로직
│  │  ├─ auth/               # 로그인 / 세션 재사용
│  │  ├─ form/               # 검색·페이지네이션·전체 조합·페어와이즈·입력 제한
│  │  ├─ security/           # SQLi / XSS / 코드 인젝션 / 재인증
│  │  ├─ testData/           # 경계값·문자 종류별 테스트 데이터 생성, 보안 페이로드
│  │  └─ report/             # 결과 기록 (runCase)
│  └─ testcase/              # 기능 단위 스펙
│     ├─ admin/product/      # 검색(search) / 생성·수정·삭제(create)
│     ├─ login/              # 로그인 보안, 중복 로그인
│     ├─ security/DI/        # 디렉터리 인덱싱
│     └─ framework/          # 프레임워크 자체 검증 (페어와이즈)
└─ .github/workflows/e2e.yml # CI: 푸시마다 페어와이즈 모드로 전체 실행
```

## 실행 방법

```bash
npm install
npx playwright install chromium
cp .env.example .env              # 데모 앱 계정이 들어 있음

npm test                          # 전체 실행 (데모 앱 자동 기동) → reports/test-results-*.xlsx
npm run test:pairwise             # 다중 검색을 페어와이즈 조합으로
npm run dashboard                 # 실행 대시보드 → http://localhost:3000
npm run demo                      # 데모 앱만 띄우기 → http://127.0.0.1:4000
```

개발 중 일부 스펙만 돌릴 때는 `SKIP_REPORT=1`로 엑셀 생성을 생략합니다.

### 데모 앱
실무 Admin UI와 같은 형태(접히는 검색 영역, 번호 블록 페이지네이션, 성공 모달, 삭제 시 재인증, 중복 로그인 차단)를
공개용으로 새로 구현한 테스트 대상입니다. 데이터는 메모리에만 있고 재시작하면 초기화됩니다.

![데모 앱 상품 목록](docs/images/demo-products.png)

## 설계 원칙

- **요구사항과 동작이 다르면 테스트를 고쳐서 통과시키지 않는다.** 테스트는 그대로 두고 버그로 보고합니다.
  알려진 버그는 조합 단위로 `knownBug`에 사유를 적어 `test.fail`로 표시해, 고쳐지면 바로 드러나게 합니다.
- **계정·URL·식별 정보는 코드에 넣지 않는다.** 전부 `.env`에서 읽고 키 목록은 `.env.example`로 관리합니다.
- **테스트가 만든 데이터는 테스트가 지운다.** 특히 저장형 XSS 데이터는 실패해도 `finally`에서 삭제합니다.
- **검색 필드는 항상 앞뒤 공백 트림을 검증한다.** 실무에서 반복적으로 나온 결함 유형입니다.
- **고정 ID 대신 화면에서 데이터를 골라 쓴다.** 데이터가 정리되거나 환경이 바뀌어도 테스트가 깨지지 않게 합니다.

## AI 협업

이 프로젝트는 Claude Code와 함께 작성했습니다. 프로젝트 규칙은 [CLAUDE.md](CLAUDE.md)에 정리했고,
AI가 만든 코드도 같은 규칙(하드코딩 금지, 버그를 테스트 수정으로 덮지 않기, 실행 후 통과 확인)을 따르게 했습니다.
