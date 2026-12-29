import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  frozenShops,
  kstDay,
  markFrozen,
  nationwideSeries,
  pricePosition,
  repairHistory,
  shopChange,
  shopSeries,
  shopStats,
  updateHistory,
} from '../shared/history.js';

const at = (iso) => Date.parse(iso);
const shop = (id, buy, sell, extra = {}) => ({ id, source: id, buyVatIncluded: true, date: null, prices: { gold24k: { buy, sell } }, ...extra });
const data = (shops, sources = [], market = { krxGold: { value: 157_000 } }) => ({ shops, sources, market });
const day = (i) => `2026-12-${String(i).padStart(2, '0')}`;
/** 날짜 i(1부터)마다 fn(i) → { krx, shops } 로 기록을 만듭니다 */
const make = (n, fn) => ({ version: 1, startedAt: day(1), fixes: ['busan-vat'], days: Object.fromEntries(Array.from({ length: n }, (_, k) => [day(k + 1), fn(k + 1)])) });

describe('매장 시세 기록', () => {
  it('한국 시간 날짜로 하루 한 칸에 쌓고, 같은 날 다시 받으면 마지막 값이 남습니다', () => {
    let h = updateHistory(null, data([shop('a', 770_000, 666_000)]), { now: at('2026-11-28T14:00:00Z') }); // 11/28 23시
    h = updateHistory(h, data([shop('a', 772_000, 668_000)]), { now: at('2026-11-28T14:30:00Z') });
    h = updateHistory(h, data([shop('a', 760_000, 660_000)]), { now: at('2026-11-28T15:30:00Z') }); // 11/29 00:30
    assert.deepEqual(Object.keys(h.days), ['2026-11-28', '2026-11-29']);
    assert.deepEqual(h.days['2026-11-28'].shops.a, [772_000, 668_000]);
    assert.equal(h.startedAt, '2026-11-28');
    assert.equal(kstDay(at('2026-11-28T15:30:00Z')), '2026-11-29');
  });

  it('시세에 적힌 날짜 칸에 기록합니다 (아침에 받은 어제 시세가 버려지거나 오늘 값이 되지 않게)', () => {
    const market = { krxGold: { value: 157_000 }, history: { krxGold: [{ date: '2026-11-27', value: 156_000 }, { date: '2026-11-28', value: 157_350 }] } };
    const h = updateHistory(null, data([shop('어제', 770_000, 666_000, { date: '2026-11-28' }), shop('오늘', 771_000, 667_000, { date: '2026-11-29' })], [], market), {
      now: at('2026-11-29T01:00:00Z'),
    });
    assert.deepEqual(Object.keys(h.days['2026-11-28'].shops), ['어제']);
    assert.equal(h.days['2026-11-28'].krx, 157_350); // 수집이 없던 날의 KRX는 일별 종가로 채움
    assert.deepEqual(Object.keys(h.days['2026-11-29'].shops), ['오늘']);
  });

  it('살 때는 부가세 포함으로 맞추고, 참고용 살 때·일주일 넘은 시세·이어 쓴 출처는 기록하지 않습니다', () => {
    const h = updateHistory(
      null,
      data(
        [
          shop('vat', 700_000, 670_000, { buyVatIncluded: false }),
          shop('ref', 690_000, null, { buyIsReference: true }),
          shop('old', 770_000, 666_000, { date: '2026-11-20' }),
          shop('carried', 770_000, 666_000),
        ],
        [{ id: 'carried', ok: false, stale: true }],
      ),
      { now: at('2026-11-29T03:00:00Z') },
    );
    assert.deepEqual(h.days, { '2026-11-29': { shops: { vat: [770_000, 670_000] }, krx: 157_000 } });
  });

  it('오래된 날은 지웁니다', () => {
    let h = null;
    for (let d = 1; d <= 5; d++) h = updateHistory(h, data([shop('a', 770_000 + d, 666_000)]), { now: at(`2026-11-0${d}T03:00:00Z`), maxDays: 3 });
    assert.deepEqual(Object.keys(h.days), ['2026-11-03', '2026-11-04', '2026-11-05']);
  });

  it('전날 대비: 기록이 빠진 날은 건너뛰고 그 전 기록과 비교합니다', () => {
    const h = make(3, (i) => ({ krx: 1, shops: i === 2 ? { b: [1, 1] } : { a: [i === 1 ? 770_000 : 773_000, i === 1 ? 666_000 : 664_000] } }));
    assert.deepEqual(shopChange(h, 'a', day(3)), { buy: 3_000, sell: -2_000, since: day(1) });
    assert.equal(shopChange(h, 'a', day(1)), null); // 첫 기록
    assert.deepEqual(shopSeries(h, 'a').map((p) => p.date), [day(1), day(3)]);
  });
});

describe('부산 "VAT별도" 기록 바로잡기', () => {
  const peers = { a: [690_000, 1], b: [691_000, 1], c: [689_000, 1] };
  const broken = {
    version: 1,
    days: {
      '2026-12-10': { krx: 1, shops: { ...peers, 'kgs-busan': [708_000, 614_000] } },
      '2026-12-11': { krx: 1, shops: { ...peers, 'kgs-busan': [778_800, 614_000] } }, // 10%가 더해진 날
    },
  };

  it('10%가 잘못 더해진 날만 되돌리고, 한 번 고친 기록은 다시 건드리지 않습니다', () => {
    const fixed = repairHistory(broken);
    assert.deepEqual(Object.values(fixed.days).map((d) => d.shops['kgs-busan'][0]), [708_000, 708_000]);
    assert.equal(broken.days['2026-12-11'].shops['kgs-busan'][0], 778_800); // 원본은 그대로
    assert.equal(repairHistory(fixed), fixed);
    assert.ok(updateHistory(broken, data([]), { now: at('2026-12-12T03:00:00Z') }).fixes.includes('busan-vat'));
  });
});

describe('가격이 멈춘 매장', () => {
  // 금값은 하루 0.5%씩 오르는데 stuck은 그대로, live는 따라 오름
  const h = make(8, (i) => ({ krx: 150_000 * (1 + i * 0.005), shops: { stuck: [670_000, 600_000], live: [680_000 + i * 1000, 600_000 + i * 1000] } }));

  it('금값이 1.5% 넘게 움직였는데 5일 넘게 같은 값이면 표시합니다', () => {
    const f = frozenShops(h);
    assert.deepEqual([...f.keys()], ['stuck']);
    assert.equal(f.get('stuck').days, 8);
    assert.equal(f.get('stuck').since, day(1));
  });

  it('금값이 안 움직였으면(주말·연휴) 같은 값이어도 정상으로 봅니다', () => {
    assert.equal(frozenShops(make(8, () => ({ krx: 150_000, shops: { a: [670_000, 600_000] } }))).size, 0);
  });

  it('매장과 그 매장 고시가 상품에 표시를 붙이고, 가격이 다시 움직이면 예전 표시를 지웁니다', () => {
    const d = { shops: [{ id: 'stuck' }, { id: 'live', frozen: { days: 9 } }], offers: [{ id: 'o', channelId: 'stuck' }, { id: 'p', channelId: 'stuck-shop' }] };
    const out = markFrozen(d, h);
    assert.equal(out.shops[0].frozen.days, 8);
    assert.equal(out.shops[1].frozen, undefined);
    assert.equal(out.offers[0].frozen.days, 8);
    assert.equal(out.offers[1].frozen, undefined); // 쇼핑몰 상품은 매장 고시가와 별개
  });
});

describe('전국 추이와 꾸준히 유리한 매장', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];
  // 매장마다 1,000원씩 차이. a가 늘 제일 싸고, i가 늘 제일 비싸게 사 줌. 매일 500원씩 움직임
  const shopsOn = (i) => Object.fromEntries(ids.map((id, k) => [id, [680_000 + k * 1000 + i * 500, 600_000 + k * 1000 + i * 500]]));

  it('그날 수집이 빠진 매장은 직전 값을 써서 최저가 선이 튀지 않습니다', () => {
    const h = make(3, (i) => {
      const s = shopsOn(i);
      if (i === 2) delete s.a; // 제일 싼 곳이 하루 빠짐
      return { krx: 150_000, shops: s };
    });
    assert.deepEqual(nationwideSeries(h, 'minBuy').map((p) => p.value), [680_500, 680_500, 681_500]);
    assert.equal(nationwideSeries(h, 'maxSell').at(-1).value, 609_500);
  });

  it('중간값보다 평균 얼마나 싼지 구하고, 기록이 적은 매장은 뺍니다', () => {
    const h = make(12, (i) => ({ krx: 150_000, shops: { ...shopsOn(i), ...(i <= 3 ? { rare: [600_000, 700_000] } : {}) } }));
    const stats = Object.fromEntries(shopStats(h).map((s) => [s.id, s]));
    assert.ok(stats.a.buyPct < -0.005 && stats.a.buyPct > -0.007); // 중간값보다 4,000원쯤 쌈
    assert.ok(stats.i.sellPct > 0.005);
    assert.equal(stats.a.buyDays, 12);
    assert.equal(stats.rare.buyPct, null);
  });
});

describe('금값의 최근 위치', () => {
  it('최근 기록 중 몇 번째로 낮은지와 최고·최저 대비를 구합니다', () => {
    const points = Array.from({ length: 30 }, (_, i) => ({ date: day((i % 28) + 1), value: 180_000 - i * 1000 }));
    points.push({ date: day(30), value: 153_500 });
    const p = pricePosition(points);
    assert.equal(p.n, 31);
    assert.equal(p.rankFromLow, 4); // 151,000 · 152,000 · 153,000 다음
    assert.equal(p.high.value, 180_000);
    assert.ok(Math.abs(p.fromHighPct - (153_500 / 180_000 - 1)) < 1e-9);
    assert.equal(pricePosition(points.slice(0, 5)), null);
  });
});
