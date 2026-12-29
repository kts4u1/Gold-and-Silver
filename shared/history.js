// 매장 시세 기록: 배포(또는 수집) 때마다 매장별 순금 1돈 살 때·팔 때를 하루 한 칸에 쌓습니다.
// 브라우저(전날 대비·추이·꾸준히 싼 매장)와 서버(기록 갱신·가격 멈춤 표시)가 함께 쓰는 순수 함수입니다.
//
// 형식: { version: 1, startedAt, fixes: [], days: { 'YYYY-MM-DD': { shops: { [매장 시세 id]: [살 때, 팔 때] }, krx } } }
//   살 때는 부가세 포함으로 맞춘 값(비교용), 팔 때는 고시가 그대로. 없으면 null.
//   칸의 날짜는 "수집한 날"이 아니라 "시세에 적힌 날"입니다. 같은 날 여러 번 받으면 마지막 값이 남습니다.

export const HISTORY_DAYS = 400;
const DAY_MS = 86400000;
const CARRY_DAYS = 3; // 전국 최저·최고를 구할 때 며칠 빈 매장은 직전 값을 이만큼까지 이어 씀
const MAX_QUOTE_AGE_DAYS = 7;

// 같은 가격이 이만큼 이어지고 그 사이 KRX 금값이 움직였으면 "갱신이 멈춘 것 같음"
const FROZEN_MIN_DAYS = 5;
const FROZEN_MIN_RECORDS = 4;
const FROZEN_KRX_MOVE = 0.015;

/** 한국 시간 날짜 (YYYY-MM-DD) */
export function kstDay(ms = Date.now()) {
  return new Date(ms + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / DAY_MS);

function median(values) {
  const v = [...values].sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/**
 * 이번 수집 결과로 기록을 갱신합니다. prev는 바꾸지 않습니다.
 * 직전 값을 이어 쓴 출처와 일주일 넘은 시세는 기록하지 않습니다.
 */
export function updateHistory(prev, data, { now = Date.now(), vatRate = 0.1, maxDays = HISTORY_DAYS } = {}) {
  const today = kstDay(now);
  const base = prev?.version === 1 ? repairHistory(prev) : null;
  const days = { ...(base?.days ?? {}) };
  const put = (day, id, value) => {
    days[day] = { krx: null, ...days[day], shops: { ...(days[day]?.shops ?? {}), [id]: value } };
  };

  const stale = new Set((data?.sources ?? []).filter((s) => s.stale || !s.ok).map((s) => s.id));
  for (const s of data?.shops ?? []) {
    const g = s.prices?.gold24k;
    if (!g || stale.has(s.source)) continue;
    const day = s.date && s.date < today ? s.date : today;
    if (dayDiff(today, day) > MAX_QUOTE_AGE_DAYS) continue;
    const buy = g.buy && !s.buyIsReference ? Math.round(s.buyVatIncluded ? g.buy : g.buy * (1 + vatRate)) : null;
    const sell = g.sell ?? null;
    if (buy || sell) put(day, s.id, [buy, sell]);
  }
  const krx = data?.market?.krxGold?.value;
  if (krx) days[today] = { shops: {}, ...days[today], krx };
  // 매장 시세만 있고 KRX가 빈 날(수집이 없던 날)은 KRX 일별 종가로 채웁니다
  for (const p of data?.market?.history?.krxGold ?? []) {
    if (days[p.date] && days[p.date].krx == null) days[p.date] = { ...days[p.date], krx: p.value };
  }

  const keep = Object.keys(days).sort().slice(-maxDays);
  const out = { version: 1, startedAt: keep[0] ?? today, fixes: base?.fixes ?? [...KNOWN_FIXES], days: {} };
  for (const d of keep) out.days[d] = days[d];
  return out;
}

// ---------- 과거 기록 바로잡기 (한 번만) ----------

const KNOWN_FIXES = ['busan-vat'];

/**
 * 2026년 11~12월에는 부산 지점의 "VAT별도" 표기를 날마다 다르게 판정해서, 어떤 날은 10%를 더한 값이 기록됐습니다
 * (708,000 ↔ 778,800). 그날 다른 매장 중간값보다 6% 넘게 비싼 부산 기록은 더했던 10%를 뺍니다.
 */
export function repairHistory(history) {
  if (history.fixes?.includes('busan-vat')) return history;
  const days = {};
  for (const [day, d] of Object.entries(history.days ?? {})) {
    const v = d.shops?.['kgs-busan'];
    const mid = median(Object.entries(d.shops ?? {}).filter(([id, x]) => id !== 'kgs-busan' && x[0]).map(([, x]) => x[0]));
    days[day] = v?.[0] && mid && v[0] / mid > 1.06 ? { ...d, shops: { ...d.shops, 'kgs-busan': [Math.round(v[0] / 1.1), v[1]] } } : d;
  }
  return { ...history, days, fixes: [...(history.fixes ?? []), 'busan-vat'] };
}

// ---------- 날짜 순으로 훑기 ----------

/** 날짜 순으로 매장별 최근 값과 "같은 값이 이어진 기간"을 갱신하며 fn(day, state, dayRecord)을 부릅니다. */
function walk(history, fn) {
  const state = new Map(); // id → { v, day, since, n, lo, hi }
  for (const day of Object.keys(history?.days ?? {}).sort()) {
    const rec = history.days[day];
    for (const [id, v] of Object.entries(rec.shops ?? {})) {
      const s = state.get(id);
      const krx = rec.krx ?? null;
      if (s && s.v[0] === v[0] && s.v[1] === v[1]) {
        s.day = day;
        s.n += 1;
        if (krx) {
          s.lo = Math.min(s.lo ?? krx, krx);
          s.hi = Math.max(s.hi ?? krx, krx);
        }
      } else {
        state.set(id, { v, day, since: day, n: 1, lo: krx, hi: krx });
      }
    }
    fn(day, state, rec);
  }
  return state;
}

function isFrozen(s) {
  return dayDiff(s.day, s.since) + 1 >= FROZEN_MIN_DAYS && s.n >= FROZEN_MIN_RECORDS && s.lo > 0 && s.hi / s.lo - 1 >= FROZEN_KRX_MOVE;
}

/**
 * 금값이 움직이는데도 며칠째 같은 가격을 올려 둔 매장 (홈페이지 날짜만 바뀌고 시세 갱신은 멈춘 곳).
 * @returns {Map<string, { since: string, days: number, krxMovePct: number }>}
 */
export function frozenShops(history) {
  const out = new Map();
  const last = Object.keys(history?.days ?? {}).sort().at(-1);
  for (const [id, s] of walk(history, () => {})) {
    if (dayDiff(last, s.day) > CARRY_DAYS || !isFrozen(s)) continue;
    out.set(id, { since: s.since, days: dayDiff(s.day, s.since) + 1, krxMovePct: s.hi / s.lo - 1 });
  }
  return out;
}

/** 수집 데이터의 매장과 그 매장 고시가 상품에 frozen 표시를 붙입니다 (추천에서 뺄 때 씀). data는 바꾸지 않습니다. */
export function markFrozen(data, history) {
  const frozen = frozenShops(history);
  const mark = (x, id) => {
    const { frozen: _old, ...rest } = x;
    return frozen.has(id) ? { ...rest, frozen: frozen.get(id) } : rest;
  };
  return {
    ...data,
    shops: (data.shops ?? []).map((s) => mark(s, s.id)),
    offers: (data.offers ?? []).map((o) => mark(o, o.channelId)),
  };
}

// ---------- 화면용 계산 ----------

/**
 * 한 매장의 day 값과 그 전에 기록된 가장 최근 날 값을 비교합니다.
 * @returns {{ buy: number|null, sell: number|null, since: string }|null} 차이 (day − 전날), since = 비교한 날
 */
export function shopChange(history, shopId, day) {
  const cur = history?.days?.[day]?.shops?.[shopId];
  if (!cur) return null;
  const before = Object.keys(history.days)
    .filter((d) => d < day && history.days[d].shops?.[shopId])
    .sort()
    .at(-1);
  if (!before) return null;
  const prev = history.days[before].shops[shopId];
  const diff = (a, b) => (a != null && b != null ? a - b : null);
  const out = { buy: diff(cur[0], prev[0]), sell: diff(cur[1], prev[1]), since: before };
  return out.buy == null && out.sell == null ? null : out;
}

/** 매장 하나의 날짜별 값. which: 0 = 살 때, 1 = 팔 때 */
export function shopSeries(history, id, which = 0) {
  return Object.keys(history?.days ?? {})
    .sort()
    .map((date) => ({ date, value: history.days[date].shops?.[id]?.[which] ?? null }))
    .filter((p) => p.value > 0);
}

/**
 * 전국 최저 살 때('minBuy') · 최고 팔 때('maxSell') 추이.
 * 그날 기록이 빈 매장은 직전 값을 3일까지 이어 써서, 수집된 매장 수가 달라 선이 튀는 것을 막습니다.
 * 가격이 멈춘 매장은 뺍니다. 매장이 5곳 미만인 날은 건너뜁니다.
 */
export function nationwideSeries(history, kind) {
  const which = kind === 'maxSell' ? 1 : 0;
  const out = [];
  walk(history, (day, state) => {
    const values = [...state.values()].filter((s) => dayDiff(day, s.day) <= CARRY_DAYS && !isFrozen(s) && s.v[which] > 0).map((s) => s.v[which]);
    if (values.length >= 5) out.push({ date: day, value: which ? Math.max(...values) : Math.min(...values) });
  });
  return out;
}

/**
 * 최근 며칠 동안 매장마다 그날 전국 중간값보다 평균 몇 % 싸게 팔고(살 때) 비싸게 사 줬는지(팔 때).
 * 하루 값에 흔들리지 않고 "꾸준히 유리한 곳"을 고르는 용도. 가격이 멈춘 날은 빼고, 기록이 적은 매장도 뺍니다.
 * @returns {Array<{ id: string, buyPct: number|null, sellPct: number|null, buyDays: number, sellDays: number }>}
 */
export function shopStats(history, { days = 30, minDays = 10 } = {}) {
  const last = Object.keys(history?.days ?? {}).sort().at(-1);
  const sums = new Map();
  walk(history, (day, state, rec) => {
    if (dayDiff(last, day) >= days) return;
    const rows = Object.keys(rec.shops ?? {}).filter((id) => !isFrozen(state.get(id)));
    for (const which of [0, 1]) {
      const priced = rows.filter((id) => rec.shops[id][which] > 0);
      if (priced.length < 8) continue;
      const mid = median(priced.map((id) => rec.shops[id][which]));
      for (const id of priced) {
        const s = sums.get(id) ?? { sum: [0, 0], n: [0, 0] };
        s.sum[which] += rec.shops[id][which] / mid - 1;
        s.n[which] += 1;
        sums.set(id, s);
      }
    }
  });
  return [...sums].map(([id, s]) => ({
    id,
    buyPct: s.n[0] >= minDays ? s.sum[0] / s.n[0] : null,
    sellPct: s.n[1] >= minDays ? s.sum[1] / s.n[1] : null,
    buyDays: s.n[0],
    sellDays: s.n[1],
  }));
}

/**
 * 지금 값이 최근 기록 중 어디쯤인지 (예측이 아니라 위치).
 * @param {Array<{date: string, value: number}>} points 날짜 순
 */
export function pricePosition(points) {
  const list = (points ?? []).filter((p) => p.value > 0);
  if (list.length < 20) return null;
  const now = list.at(-1);
  const high = list.reduce((a, b) => (b.value > a.value ? b : a));
  const low = list.reduce((a, b) => (b.value < a.value ? b : a));
  return {
    n: list.length,
    rankFromLow: list.filter((p) => p.value < now.value).length + 1,
    high,
    low,
    fromHighPct: now.value / high.value - 1,
    fromLowPct: now.value / low.value - 1,
  };
}
