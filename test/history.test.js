import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { historySeries, kstDay, pickMaxSell, pickMinBuy, pickShop, shopChange, updateHistory } from '../shared/history.js';

const at = (iso) => Date.parse(iso);
const shop = (id, buy, sell, extra = {}) => ({ id, source: id, buyVatIncluded: true, date: null, prices: { gold24k: { buy, sell } }, ...extra });
const data = (shops, sources = []) => ({ shops, sources, market: { krxGold: { value: 157_000 } } });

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

  it('살 때는 부가세 포함으로 맞추고, 참고용 살 때·지난 날짜 시세·이어 쓴 출처는 오늘 칸에 넣지 않습니다', () => {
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
    assert.deepEqual(h.days['2026-11-29'].shops, { vat: [770_000, 670_000] });
  });

  it('오래된 날은 지웁니다', () => {
    let h = null;
    for (let d = 1; d <= 5; d++) h = updateHistory(h, data([shop('a', 770_000 + d, 666_000)]), { now: at(`2026-11-0${d}T03:00:00Z`), maxDays: 3 });
    assert.deepEqual(Object.keys(h.days), ['2026-11-03', '2026-11-04', '2026-11-05']);
  });

  it('어제 대비: 기록이 빠진 날은 건너뛰고 그 전 기록과 비교합니다', () => {
    let h = updateHistory(null, data([shop('a', 770_000, 666_000)]), { now: at('2026-11-26T03:00:00Z') });
    h = updateHistory(h, data([shop('b', 1, 1)]), { now: at('2026-11-27T03:00:00Z') }); // a 없음
    h = updateHistory(h, data([shop('a', 773_000, 664_000)]), { now: at('2026-11-28T03:00:00Z') });
    assert.deepEqual(shopChange(h, 'a', '2026-11-28'), { buy: 3_000, sell: -2_000, since: '2026-11-26' });
    assert.equal(shopChange(h, 'a', '2026-11-26'), null); // 첫 기록
  });

  it('추이: 전국 최저 살 때·최고 팔 때·매장 하나', () => {
    let h = updateHistory(null, data([shop('a', 770_000, 666_000), shop('b', 765_000, 670_000)]), { now: at('2026-11-27T03:00:00Z') });
    h = updateHistory(h, data([shop('a', 760_000, 660_000), shop('b', 768_000, null)]), { now: at('2026-11-28T03:00:00Z') });
    assert.deepEqual(historySeries(h, pickMinBuy).map((p) => p.value), [765_000, 760_000]);
    assert.deepEqual(historySeries(h, pickMaxSell).map((p) => p.value), [670_000, 660_000]);
    assert.deepEqual(historySeries(h, pickShop('b', 1)).map((p) => p.date), ['2026-11-27']);
  });
});
