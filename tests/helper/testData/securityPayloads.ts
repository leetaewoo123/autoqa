// 검색 필드/생성 폼 보안 점검에 반복적으로 쓰이는 Code Injection / SQL Injection / XSS 페이로드 목록
// 코드 인젝션(CI): 템플릿 엔진/표현식 언어별 문법으로 무해한 곱셈식을 넣는다.
// 서버에서 코드로 실행되면 화면에 계산 결과(CODE_INJECTION_EVALUATED)가 나타난다.
// 우연히 화면에 있을 법한 숫자(예: 49)와 헷갈리지 않도록 흔하지 않은 곱셈 결과를 쓴다
export const CODE_INJECTION_PAYLOADS = ['{{1337*7331}}', '${1337*7331}', '<%= 1337*7331 %>', '#{1337*7331}'];
export const CODE_INJECTION_EVALUATED = '9801547';

export const SQL_INJECTION_PAYLOADS = [
  "' OR '1'='1",
  "' OR 1=1 --",
  "'; DROP TABLE products; --",
  "' UNION SELECT NULL--",
];

export const XSS_PAYLOADS = ['<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '"><script>alert(2)</script>'];
