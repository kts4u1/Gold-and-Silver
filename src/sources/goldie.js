// 금골디 (goldie.co.kr): 제휴 금은방에 금을 파는 플랫폼. 시세 페이지의 "살 때 / 팔 때" 표 (1g 기준).
// 팔 때(매입) 시세 참고용입니다. 살 때 값은 국제 시세+부가세보다 낮아 실물 판매가로 볼 수 없어서
// 구매처 순위에는 넣지 않습니다.
import { load } from 'cheerio';
import { GRAMS_PER_DON } from '../../shared/compare.js';
import { fetchText } from '../http.js';

const URL = 'https://www.goldie.co.kr/gold-price';
const ROWS = { '금 24K': 'gold24k', '금 18K': 'gold18k', '금 14K': 'gold14k', 백금: 'platinum', 은: 'silver' };

export function parseGoldie(html) {
  const $ = load(html);
  const table = $('table')
    .filter((_, t) => /살 때/.test($(t).find('thead').text()) && /팔 때/.test($(t).find('thead').text()))
    .first();
  if (!table.length) throw new Error('금골디 시세 표를 찾지 못했습니다');
  const head = table.find('thead tr').first().children().toArray().map((c) => $(c).text().trim());
  const buyIdx = head.indexOf('살 때');
  const sellIdx = head.indexOf('팔 때');
  // 칸에 "164,441원-820원(0.50%)"처럼 변동폭이 붙어 있어 첫 "N원"만 읽고, 1g 값을 1돈으로 바꿉니다
  const perDon = (cell) => {
    const m = /([\d,]+)\s*원/.exec($(cell).text());
    const n = m ? Number(m[1].replace(/,/g, '')) : 0;
    return n > 0 ? Math.round(n * GRAMS_PER_DON) : null;
  };
  const prices = {};
  table.find('tbody tr').each((_, tr) => {
    const cells = $(tr).children('th,td').toArray();
    const key = ROWS[$(cells[0]).text().trim()];
    if (key) prices[key] = { buy: perDon(cells[buyIdx]), sell: perDon(cells[sellIdx]) };
  });
  if (!prices.gold24k?.sell) throw new Error('금골디 순금 시세를 읽지 못했습니다');
  for (const k of ['gold18k', 'gold14k']) if (prices[k]) prices[k].buy = null; // 제품 판매가가 아니라 시세 환산값
  return {
    id: 'goldie',
    name: '금골디 (제휴 금은방)',
    region: '전국 제휴 금은방 · 택배 매입',
    url: URL,
    source: 'goldie',
    prices,
    buyVatIncluded: true,
    buyIsReference: true,
    at: null,
    date: null,
    notes: ['금 매입 플랫폼의 기준 시세(1g)를 1돈으로 바꾼 값입니다. 실제 매입가는 감정 후 정해집니다'],
  };
}

export async function fetchGoldie() {
  return { market: {}, shops: [parseGoldie(await fetchText(URL))], offers: [] };
}
