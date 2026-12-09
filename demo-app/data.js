// 데모 Admin 앱의 인메모리 데이터 (서버를 재시작하면 초기 시드로 돌아간다).
// 테스트가 매번 같은 조건에서 시작하도록 시드는 고정값(결정적 난수)으로 만든다.

const CATEGORIES = [
  { value: 'ELEC', label: 'Electronics' },
  { value: 'HOME', label: 'Home & Living' },
  { value: 'BOOK', label: 'Books' },
  { value: 'FOOD', label: 'Food' },
];

// 검색 테스트가 부분 일치/대소문자/특수문자 케이스를 모두 다룰 수 있도록 이름을 섞어 둔다
const NAMES = {
  ELEC: ['Wireless Mouse', 'Mechanical Keyboard', 'USB-C Hub (4-Port)', 'Noise Cancelling Headphones', 'Smart Watch', 'Portable SSD 1TB', 'Webcam HD', 'Bluetooth Speaker'],
  HOME: ['Ceramic Mug', 'Desk Lamp', 'Cotton Blanket', 'Air Purifier', 'Kitchen Scale', 'Plant Pot & Saucer', 'Wall Clock'],
  BOOK: ['Clean Code', 'Refactoring', 'Domain-Driven Design', 'Testing Web APIs', 'The Pragmatic Programmer', 'Effective TypeScript'],
  FOOD: ['Green Tea', 'Dark Chocolate 70%', 'Roasted Almonds', 'Instant Ramen', 'Olive Oil', 'Honey Jar'],
};

// 결정적 난수 (LCG): 실행할 때마다 같은 시드 데이터를 만든다
function lcg(seed) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

function seedProducts() {
  const rand = lcg(20261209);
  const products = [];
  let seq = 1;
  // 카테고리별 이름을 돌려가며 57건 생성 (페이지 크기 10/20/50에서 모두 마지막 페이지가 꽉 차지 않도록)
  for (let round = 0; products.length < 57; round++) {
    for (const cat of CATEGORIES) {
      const names = NAMES[cat.value];
      const base = names[round % names.length];
      const name = round < names.length ? base : `${base} v${Math.floor(round / names.length) + 1}`;
      const day = 1 + Math.floor(rand() * 28);
      const month = 1 + Math.floor(rand() * 11);
      products.push({
        id: `P${String(seq).padStart(7, '0')}`,
        name,
        category: cat.value,
        price: (1 + Math.floor(rand() * 200)) * 500,
        onSale: rand() < 0.35,
        description: `${name} - demo item`,
        createdAt: `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      });
      seq++;
      if (products.length >= 57) break;
    }
  }
  return products;
}

module.exports = { CATEGORIES, seedProducts };
