// 매장 시세 기록: 배포(또는 수집) 때마다 그날의 매장별 순금 1돈 살 때·팔 때를 하루 한 칸에 쌓습니다.
// 브라우저(어제 대비·추이 차트)와 서버(기록 갱신)가 함께 쓰는 순수 함수입니다.
//
// 형식: { version: 1, startedAt: 'YYYY-MM-DD', days: { 'YYYY-MM-DD': { shops: { [매장 시세 id]: [살 때, 팔 때] }, krx } } }
//   살 때는 부가세 포함으로 맞춘 값(비교용), 팔 때는 고시가 그대로. 없으면 null.
//   같은 날 여러 번 갱신되면 마지막 값(그날 마감 값)이 남습니다.

export const HISTORY_DAYS = 400;

/** 한국 시간 날짜 (YYYY-MM-DD) */
export function kstDay(ms = Date.now()) {
  return new Date(ms + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * 이번 수집 결과로 기록을 갱신합니다. prev는 바꾸지 않습니다.
 * 오늘 날짜가 아닌 시세(며칠 전 값)와 이번에 못 받아 직전 값을 이어 쓴 출처는 오늘 칸에 넣지 않습니다.
 */
export function updateHistory(prev, data, { now = Date.now(), vatRate = 0.1, maxDays = HISTORY_DAYS } = {}) {
  const day = kstDay(now);
  const stale = new Set((data?.sources ?? []).filter((s) => s.stale || !s.ok).map((s) => s.id));
  const today = {};
  for (const s of data?.shops ?? []) {
    const g = s.prices?.gold24k;
    if (!g || stale.has(s.source)) continue;
    if (s.date && s.date !== day) continue;
    const buy = g.buy && !s.buyIsReference ? Math.round(s.buyVatIncluded ? g.buy : g.buy * (1 + vatRate)) : null;
    const sell = g.sell ?? null;
    if (buy || sell) today[s.id] = [buy, sell];
  }

  const days = { ...(prev?.version === 1 ? prev.days : {}) };
  const krx = data?.market?.krxGold?.value ?? days[day]?.krx ?? null;
  if (Object.keys(today).length || krx) {
    days[day] = { shops: { ...(days[day]?.shops ?? {}), ...today }, krx };
  }
  const keep = Object.keys(days).sort().slice(-maxDays);
  const out = { version: 1, startedAt: prev?.startedAt ?? day, days: {} };
  for (const d of keep) out.days[d] = days[d];
  if (keep.length && out.startedAt > keep[0]) out.startedAt = keep[0];
  return out;
}

/**
 * 한 매장의 오늘 값과 그 전에 기록된 가장 최근 날 값을 비교합니다.
 * @returns {{ buy: number|null, sell: number|null, since: string }|null} 차이 (오늘 − 전날), since = 비교한 날
 */
export function shopChange(history, shopId, day) {
  const days = Object.keys(history?.days ?? {}).sort();
  const cur = history?.days?.[day]?.shops?.[shopId];
  if (!cur) return null;
  for (let i = days.length - 1; i >= 0; i--) {
    if (days[i] >= day) continue;
    const before = history.days[days[i]].shops?.[shopId];
    if (!before) continue;
    const diff = (a, b) => (a != null && b != null ? a - b : null);
    const out = { buy: diff(cur[0], before[0]), sell: diff(cur[1], before[1]), since: days[i] };
    return out.buy == null && out.sell == null ? null : out;
  }
  return null;
}

/**
 * 날짜별 값 목록. pick(day 기록) → 숫자 또는 null.
 * 기본 제공: 전국 최저 살 때, 전국 최고 팔 때, 매장 하나.
 */
export function historySeries(history, pick) {
  return Object.keys(history?.days ?? {})
    .sort()
    .map((date) => ({ date, value: pick(history.days[date]) }))
    .filter((p) => Number.isFinite(p.value));
}

export const pickMinBuy = (d) => {
  const v = Object.values(d.shops ?? {}).map((x) => x[0]).filter((x) => x > 0);
  return v.length ? Math.min(...v) : null;
};
export const pickMaxSell = (d) => {
  const v = Object.values(d.shops ?? {}).map((x) => x[1]).filter((x) => x > 0);
  return v.length ? Math.max(...v) : null;
};
export const pickShop = (id, which = 0) => (d) => d.shops?.[id]?.[which] ?? null;
