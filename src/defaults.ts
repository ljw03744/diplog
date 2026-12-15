import { ruleGroupLabel, shares } from './labels';
import type { AppState, LogItem, Rule, RuleGroup, Ticker } from './types';
import { fmtMoney, nowIso, tradeDay, uid } from './util';

const SEMI_PRE = 'Precondition: only when the semiconductor index has broken below its 20-week MA.';
/** 2026-12-01 전까지의 조건 (5일선 최하단 포함) */
const OLD_BB_NOTE =
  'Below the 200-day MA, after RSI has dropped under 30 at least once: the 5-day MA is at its lowest and price touches the lower Bollinger Band. Buy on every day that meets this.';
/** 2026-12-01: '5일선 최하단' 조건 삭제 (BB 하단 터치로 대체) */
const BB_NOTE =
  'Below the 200-day MA, after RSI has dropped under 30 at least once: price touches the lower Bollinger Band. Buy on every day that meets this.';
/** 2026-11-21 규칙 변경: 볼밴 하단 매수는 하루 1주가 아니라 비중 3% (금액 기준) */
const BB_CHANGE = 'Changed Nov 21, 2026: 3% per signal (was 2%). Sized by amount now, not 1 share a day.';
const COMMON_BB_NOTE = '1 share on each day price touches the lower Bollinger Band while below the 200-day MA.';
/** 2026-11-22: BB-dip은 살 때마다 그 순간 현금 잔고의 3% (rev 4 시절 메모) */
const BB_CASH_NOTE_3 = 'Each buy is 3% of your cash balance at that moment, so buys get smaller as cash goes down.';
/** 2026-12-01: BB-dip 3% → 5% (백테스트 결과, 종료 시점에도 현금 50~80%가 남음) */
const BB_CASH_NOTE = 'Each buy is 5% of your cash balance at that moment, so buys get smaller as cash goes down.';
const BB_CHANGE_5 = 'Changed Dec 1, 2026: 5% per signal (was 3%).';
/** 2026-12-01: 20일선 매수는 일봉 이평선 정배열일 때만, 선택 사항 */
const MA20_NOTE = 'Optional. Only while the daily MAs are in order (normal alignment).';
const OLD_BB_NAME = 'Lower BB after RSI<30';
const BB_NAME = 'BB-dip';

/** ETF 규칙을 반도체 종목에 쓸 때의 전제 조건 (예전 반도체 규칙의 메모) */
const ETF_SEMI_NOTE = 'Semis: only after the semiconductor index has broken below its 20-week MA.';

/**
 * 기본 규칙 개정 번호.
 * 2 = 볼밴 하단 3% + 하루 1주 규칙 없앰
 * 3 = 나스닥·반도체 규칙을 ETF 하나로 합침 (반도체는 200주선만 남김)
 * 4 = 볼밴 규칙 이름 BB-dip, '씨드' 대신 '현금'
 * 5 = BB-dip 3% → 5%, BB-dip '5일선 최하단' 조건 삭제, 20일선 터치는 정배열일 때만·선택 사항
 * 6 = 진행 중인 BB-dip 일정(규칙 사본이 3%)도 5%로
 * 7 = 주봉 규칙 추가 (ETF 100주 40%·200주 50%, 개별 100주 20%·200주 30%, 모두 5일), 반도체 200주선 70% 1일 → 5일,
 *     개별주 RSI<30(BB-dip) 규칙 삭제, 데이터 정리: 지난주 NVDA 기간 분할 일정 삭제 후 3주 @ $130 규칙 외 매수로 기록
 */
export const RULES_REV = 7;
const OLD_STOCK_NOTE = 'Swing trades: enter 20% of your cash as the seed. No leveraged ETFs until the 200-day MA breaks.';
const STOCK_NOTE = 'Swing trades: use 20% of your cash. No leveraged ETFs until the 200-day MA breaks.';
const OLD_200W_NOTE = 'Essentially all-in. Afterwards, keep going with the ETF lower-BB rule.';
const OLD_NOTE_200W_REV4 = 'Essentially all-in. Afterwards, keep going with the ETF BB-dip rule.';
/** 2026-12-15: 반도체 200주선 70%를 1일 → 5일에 나눠 */
const NOTE_200W = 'Nearly all-in, spread over 5 days. Afterwards, keep going with the ETF BB-dip rule.';
/** 2026-12-15: ETF 200주선은 나스닥 ETF용. 반도체 ETF는 '반도체만' 200주선(70%)이 먼저 */
const ETF_200W_NOTE = 'For semis ETFs, use the semis-only 200-week rule (70%) instead.';

export const DEFAULT_GROUP_ORDER: RuleGroup[] = ['ETF', '반도체', '개별', '공통'];

type WeekRow = { name: string; percent: number; days: number; note?: string };

/** 2026-12-15 추가: 주봉 이평선 규칙 (ETF: 100주 40%·200주 50%, 개별: 100주 20%·200주 30%, 모두 5일) */
const WEEK_RULES: Record<'ETF' | '개별', WeekRow[]> = {
  ETF: [
    { name: '100-week MA touch', percent: 40, days: 5 },
    { name: '200-week MA touch', percent: 50, days: 5, note: ETF_200W_NOTE },
  ],
  개별: [
    { name: '100-week MA touch', percent: 20, days: 5 },
    { name: '200-week MA touch', percent: 30, days: 5 },
  ],
};

function weekRules(group: 'ETF' | '개별', prefix: string, note: string): Rule[] {
  return WEEK_RULES[group].map((w) => ({
    id: `${prefix}-${w.name.startsWith('100') ? '100w' : '200w'}`,
    name: w.name,
    group,
    type: 'split' as const,
    percent: w.percent,
    days: w.days,
    sharesPerDay: 0,
    note: [note, w.note].filter(Boolean).join('\n'),
  }));
}

function maRules(group: RuleGroup, prefix: string, note = '', week: Rule[] = []): Rule[] {
  const rows: [string, number, number][] = [
    ['20-day MA touch', 5, 1],
    ['50-day MA touch', 15, 5],
    ['100-day MA touch', 20, 5],
    ['200-day MA touch', 25, 5],
  ];
  return [
    ...rows.map(([name, percent, days], i) => ({
      id: `${prefix}-${i + 1}`,
      name,
      group,
      type: 'split' as const,
      percent,
      days,
      sharesPerDay: 0,
      note: i === 0 ? [note, MA20_NOTE].filter(Boolean).join('\n') : note,
    })),
    ...week,
    {
      id: `${prefix}-bb`,
      name: BB_NAME,
      group,
      type: 'signal',
      percent: 5,
      days: 0,
      sharesPerDay: 0,
      note: [note, BB_NOTE, BB_CASH_NOTE, BB_CHANGE_5].filter(Boolean).join('\n'),
    },
  ];
}

export const DEFAULT_RULES: Rule[] = [
  ...maRules('ETF', 'etf', ETF_SEMI_NOTE, weekRules('ETF', 'etf', ETF_SEMI_NOTE)),
  {
    id: 'semi-200w',
    name: '200-week MA touch',
    group: '반도체',
    type: 'split',
    percent: 70,
    days: 5,
    sharesPerDay: 0,
    note: [SEMI_PRE, NOTE_200W].join('\n'),
  },
  // 개별주에는 BB-dip(RSI<30) 규칙을 두지 않는다
  ...maRules('개별', 'stock', STOCK_NOTE, weekRules('개별', 'stock', STOCK_NOTE)).filter((r) => r.type === 'split'),
];

export const DEFAULT_TICKERS: Ticker[] = [
  { id: 't-qld', symbol: 'QLD', name: 'Nasdaq-100 2x', currency: 'USD', account: '직투', group: '나스닥' },
  { id: 't-usd', symbol: 'USD', name: 'Semiconductors 2x', currency: 'USD', account: '직투', group: '반도체' },
  {
    id: 't-tiger-qld',
    symbol: 'TIGER 나스닥100레버리지',
    name: 'ISA · Nasdaq-100 2x',
    currency: 'KRW',
    account: 'ISA',
    group: '나스닥',
  },
  { id: 't-boxx', symbol: 'BOXX', name: 'Short-term T-bills (savings)', currency: 'USD', account: '직투', group: '채권' },
];

export const DEFAULT_COMMON_CHECKS = [
  'The price is in a downtrend.',
  "We're not between a 200-day MA touch and normalization (daily MAs back in order). The BB rules are exempt.",
  'I checked the priority: Semis > Nasdaq.',
];

export function initialState(): AppState {
  return {
    version: 1,
    tickers: DEFAULT_TICKERS,
    rules: DEFAULT_RULES,
    commonChecks: DEFAULT_COMMON_CHECKS,
    plans: [],
    logs: [],
    savings: [],
    cash: { ISA: null, 직투: null, updatedAt: null },
    closedDays: [],
    fx: { usdKrw: null, updatedAt: null },
    settings: {
      lastBackupAt: null,
      rulesRev: RULES_REV,
      savingsSymbol: 'BOXX',
      savingsTarget: 60,
      ruleGroupOrder: DEFAULT_GROUP_ORDER,
    },
  };
}

/* ───────── Default rule revisions ─────────
 * When the app changes a default rule, data already on the phone is updated once.
 * Only rules that still look like the old default are touched, and every change
 * goes into the log like a hand edit would.
 */

const REV2_REASON = 'Rule change (Nov 21, 2026): lower-BB buys are now 3% per signal by amount, not 1 share a day.';

const REV3_REASON =
  'Rule change (Nov 22, 2026): Nasdaq and semis rules were nearly the same, so rules are now split into ETF and individual stocks. Semis keeps only the 200-week MA touch.';

/** rev: 저장된 데이터의 개정 번호 (없으면 1) */
export function migrateRules(s: AppState, rev: number): AppState {
  if (rev >= RULES_REV) return s;
  const logs: LogItem[] = [];
  const at = nowIso();
  const addLog = (kind: 'rule-edit' | 'rule-delete', label: string, detail: string, reason: string, planId: string | null = null) =>
    logs.push({ id: uid(), at, kind, planId, label, detail, reason });
  // 예전 데이터에는 '나스닥' 같은 그룹 값이 남아 있을 수 있다
  const groupOf = (r: Rule) => r.group as string;
  let rules = s.rules;

  if (rev < 2) {
    rules = rules.flatMap((r): Rule[] => {
      const label = `[${ruleGroupLabel(r.group)}] ${r.name}`;
      if ((r.id === 'ndx-bb' || r.id === 'semi-bb') && r.type === 'signal' && r.percent === 2) {
        addLog('rule-edit', label, '2% per signal → 3% per signal, note edited', REV2_REASON);
        return [{ ...r, percent: 3, note: [r.note.trim(), BB_CHANGE].filter(Boolean).join('\n') }];
      }
      if (r.id === 'common-bb-1' && r.type === 'fixed') {
        addLog('rule-delete', label, `${shares(r.sharesPerDay)} per signal (replaced by the 3% lower-BB rule)`, REV2_REASON);
        return [];
      }
      return [r];
    });
  }

  if (rev < 3) {
    const before = rules;
    const same = (a: Rule, b: Rule | undefined) =>
      !!b && a.type === b.type && a.percent === b.percent && a.days === b.days && a.sharesPerDay === b.sharesPerDay;
    const removed: string[] = [];
    rules = before.flatMap((r): Rule[] => {
      if (groupOf(r) === '나스닥') {
        const note = r.id.startsWith('ndx-') && !r.note.includes(ETF_SEMI_NOTE) ? [r.note.trim(), ETF_SEMI_NOTE].filter(Boolean).join('\n') : r.note;
        return [{ ...r, group: 'ETF', note }];
      }
      // 나스닥 규칙과 똑같은 기본 반도체 규칙은 ETF 규칙과 겹치므로 뺀다. 직접 바꾼 것은 '반도체만'으로 남긴다
      if (groupOf(r) === '반도체' && /^semi-(\d|bb$)/.test(r.id) && same(r, before.find((x) => x.id === r.id.replace('semi-', 'ndx-')))) {
        removed.push(r.name);
        return [];
      }
      return [r];
    });
    const changed = before.some((r) => groupOf(r) === '나스닥') || removed.length > 0;
    if (changed) {
      const detail = ['Nasdaq rules → ETF (used for Nasdaq and semis ETFs)'];
      if (removed.length) detail.push(`Removed duplicate semis rules: ${removed.join(', ')}`);
      addLog('rule-edit', 'Rule groups', detail.join('\n'), REV3_REASON);
    }
  }

  let plans = s.plans;
  if (rev < 4) {
    rules = rules.map((r) => {
      let next = r;
      if (r.type === 'signal' && r.name === OLD_BB_NAME) {
        addLog('rule-edit', `[${ruleGroupLabel(r.group)}] ${BB_NAME}`, `name ${OLD_BB_NAME} → ${BB_NAME}, note edited`, REV4_REASON);
        next = { ...r, name: BB_NAME, note: [r.note.trim(), BB_CASH_NOTE_3].filter(Boolean).join('\n') };
      }
      // 메모 속 '씨드' 표현을 '현금'으로
      const note = next.note.replace(OLD_STOCK_NOTE, STOCK_NOTE).replace(OLD_200W_NOTE, OLD_NOTE_200W_REV4);
      return note === next.note ? next : { ...next, note };
    });
    plans = plans.map((p) => (p.ruleType === 'signal' && p.ruleName === OLD_BB_NAME ? { ...p, ruleName: BB_NAME } : p));
  }

  if (rev < 5) {
    rules = rules.map((r) => {
      const label = `[${ruleGroupLabel(r.group)}] ${r.name}`;
      if (r.type === 'signal' && r.name === BB_NAME) {
        // 기본값(3%)과 같은 BB-dip만 5%로. 직접 바꾼 비중은 그대로 둔다
        const toFive = r.percent === 3;
        // 메모에 예전 기본 조건 문장이 그대로 있으면 '5일선 최하단'을 뺀 문장으로
        const oldCond = r.note.includes(OLD_BB_NOTE);
        if (toFive || oldCond) {
          let note = r.note.replace(OLD_BB_NOTE, BB_NOTE);
          const detail: string[] = [];
          if (toFive) {
            note = [...note.replace(BB_CASH_NOTE_3, BB_CASH_NOTE).split('\n').filter((l) => l.trim() !== BB_CHANGE), BB_CHANGE_5]
              .map((l) => l.trim())
              .filter(Boolean)
              .join('\n');
            detail.push('3% per signal → 5% per signal');
          }
          if (oldCond) detail.push('condition: removed "5-day MA at its lowest"');
          addLog('rule-edit', label, `${detail.join(', ')}, note edited`, [toFive && REV5_BB_REASON, oldCond && REV5_COND_REASON].filter(Boolean).join(' '));
          return { ...r, percent: toFive ? 5 : r.percent, note };
        }
        return r;
      }
      // 기본 20일선 규칙(5% 하루)에 '정배열일 때만, 선택' 메모를 붙인다
      if (r.type === 'split' && r.name === '20-day MA touch' && r.percent === 5 && r.days === 1 && !r.note.includes(MA20_NOTE)) {
        addLog('rule-edit', label, 'note edited: optional, only while the daily MAs are in order', REV5_MA20_REASON);
        return { ...r, note: [r.note.trim(), MA20_NOTE].filter(Boolean).join('\n') };
      }
      return r;
    });
  }

  if (rev < 6) {
    // 일정은 만든 시점의 규칙 사본이라 rev 5에서 규칙만 5%가 되고, 진행 중인 BB-dip 일정은 3%로 계속 산다.
    // 신호마다 일정은 끝나는 날이 없으므로, 진행 중이고 3%인 것만 5%로 맞춘다
    plans = plans.map((p) => {
      if (p.status !== 'active' || p.ruleType !== 'signal' || p.ruleName !== BB_NAME || p.percent !== 3) return p;
      const t = s.tickers.find((x) => x.id === p.tickerId);
      addLog('rule-edit', `${t?.symbol ?? 'Deleted ticker'} · ${p.ruleName}`, '3% per signal → 5% per signal (plan in progress)', REV6_PLAN_REASON, p.id);
      return { ...p, percent: 5 };
    });
  }

  if (rev < 7) {
    // 개별주 RSI<30 이후 볼밴 규칙은 잘못 만들어진 것: 삭제
    rules = rules.filter((r) => {
      const wrong = r.group === '개별' && r.type === 'signal' && (r.id === 'stock-bb' || /BB-dip|RSI/i.test(`${r.name}\n${r.note}`));
      if (wrong) addLog('rule-delete', `[${ruleGroupLabel(r.group)}] ${r.name}`, `${r.percent}% per signal (individual stocks have no RSI<30 rule)`, REV7_RULE_REASON);
      return !wrong;
    });
    // 반도체 200주선 70%: 1일 → 5일 (기본값 그대로인 것만)
    rules = rules.map((r) => {
      if (r.group !== '반도체' || r.type !== 'split' || r.name !== '200-week MA touch' || r.percent !== 70 || r.days !== 1) return r;
      addLog('rule-edit', `[${ruleGroupLabel(r.group)}] ${r.name}`, '70% in 1 day → 70% over 5 days, note edited', REV7_RULE_REASON);
      return { ...r, days: 5, note: r.note.replace(OLD_NOTE_200W_REV4, NOTE_200W) };
    });
    // 주봉 규칙 추가: 그룹의 마지막 기간 분할 규칙 뒤에, 같은 이름이 없을 때만
    for (const [group, prefix, note] of [['ETF', 'etf', ETF_SEMI_NOTE], ['개별', 'stock', STOCK_NOTE]] as const) {
      const add = weekRules(group, prefix, note).filter((w) => !rules.some((r) => r.group === group && r.name === w.name));
      if (add.length === 0) continue;
      const at = rules.reduce((k, r, i) => (r.group === group && r.type === 'split' ? i : k), -1);
      const pos = at < 0 ? rules.length : at + 1;
      rules = [...rules.slice(0, pos), ...add.map((w) => ({ ...w, id: rules.some((r) => r.id === w.id) ? uid() : w.id })), ...rules.slice(pos)];
      for (const w of add) addLog('rule-edit', `[${ruleGroupLabel(group)}] ${w.name}`, `Added: ${w.percent}% over ${w.days} days`, REV7_RULE_REASON);
    }

    // 2026-12-15 데이터 정리: 지난주(12/7~12/13)에 만든 NVDA 기간 분할 일정은 하루 1주가 안 나와 첫날 3주를 $130에 삼.
    // 그 일정이 딱 하나일 때만 지우고, 생성일 거래일에 3주 @ $130 규칙 외 매수로 남긴다. 현금은 건드리지 않는다
    const isNvda = (t: Ticker) => /^NVDA$/i.test(t.symbol.trim()) || /엔비디아|nvidia/i.test(t.name);
    const from = new Date(2026, 11, 7).getTime();
    const to = new Date(2026, 11, 14).getTime();
    const hits = plans.filter((p) => {
      const t = s.tickers.find((x) => x.id === p.tickerId);
      const at = new Date(p.createdAt).getTime();
      return p.ruleType === 'split' && !!t && isNvda(t) && at >= from && at < to;
    });
    if (hits.length === 1) {
      const p = hits[0];
      const t = s.tickers.find((x) => x.id === p.tickerId)!;
      const market = t.currency === 'KRW' ? 'KR' : 'US';
      const date = tradeDay(market, new Date(p.createdAt), s.closedDays.filter((c) => c.market === market).map((c) => c.date));
      const done = p.entries.filter((e) => e.actualQty !== null).length;
      plans = plans.filter((x) => x.id !== p.id);
      logs.push({ id: uid(), at, kind: 'delete', planId: p.id, label: `${t.symbol} · ${p.ruleName}`, detail: `Plan deleted (had ${done} buys)`, reason: REV7_REASON });
      logs.push({
        id: uid(),
        at,
        kind: 'off-rule',
        planId: null,
        label: t.symbol,
        detail: `3 shares @ ${fmtMoney(130, t.currency)}`,
        reason: REV7_REASON,
        buy: { tickerId: t.id, qty: 3, price: 130, date },
      });
    }
  }

  return { ...s, rules, plans, logs: [...logs.reverse(), ...s.logs], settings: { ...s.settings, rulesRev: RULES_REV } };
}

const REV7_RULE_REASON =
  'Rule change (Dec 15, 2026): added 100-week (ETF 40%, stocks 20%) and 200-week (ETF 50%, stocks 30%) MA rules over 5 days; semis 200-week 70% now over 5 days; removed the individual-stock RSI<30 rule, which was made by mistake.';

const REV7_REASON =
  'Data fix (Dec 15, 2026): the 5-day split came to less than 1 share a day, so all 3 shares were bought at $130 on the day the plan was made. Plan removed and the buy recorded as one entry.';

const REV6_PLAN_REASON =
  'Rule change (Dec 1, 2026): BB-dip is now 5% per signal. Plans keep a copy of the rule from when they started, so this in-progress plan was moved from 3% to 5% as well.';

const REV5_BB_REASON =
  'Rule change (Dec 1, 2026): BB-dip is now 5% per signal (was 3%). Backtest: even at 5%, 50-80% of cash was still left when each downturn ended.';

const REV5_COND_REASON =
  'Rule change (Dec 1, 2026): BB-dip no longer needs the 5-day MA to be the lowest; the lower-band touch replaces it.';

const REV5_MA20_REASON =
  'Rule note (Dec 1, 2026): the 20-day MA buy is optional and only applies while the daily MAs are in order.';

const REV4_REASON =
  'Rule change (Nov 22, 2026): renamed to BB-dip. Each buy is now 3% of the cash balance at that moment, not a fixed amount.';

/* ───────── Korean → English migration ─────────
 * The app used to ship Korean defaults. Default rules, checklist items, ticker
 * descriptions and plan rule names that still match the old Korean text exactly
 * are switched to English. Anything the user wrote or edited is left alone, and
 * so are log entries, which are records.
 */

const KO_SEMI_PRE = '전제 조건: 반도체 지수가 20주 이평선을 뚫고 내려온 경우에만.';
const KO_BB_NOTE =
  '200일 이평선 밑이고 RSI < 30이 한 번이라도 된 뒤, 5일 이평선이 가장 하단 + 주가가 볼린저 밴드 하단 터치. 조건을 만족하는 날마다.';
const KO_STOCK_NOTE = '스윙 투자: 씨드는 현금의 20%를 기준으로 입력. 레버리지는 200일선이 뚫리기 전까지 사지 않는다.';

const RULE_NAME_KO_EN: Record<string, string> = {
  '20일선 터치': '20-day MA touch',
  '50일선 터치': '50-day MA touch',
  '100일선 터치': '100-day MA touch',
  '200일선 터치': '200-day MA touch',
  'RSI<30 이후 볼밴 하단': 'Lower BB after RSI<30',
  '200주선 터치': '200-week MA touch',
  '200일선 아래 · 볼밴 하단 · 하루 1주': 'Below 200-day · lower BB · 1 share',
};

const NOTE_KO_EN: Record<string, string> = {
  [KO_SEMI_PRE]: SEMI_PRE,
  [KO_BB_NOTE]: OLD_BB_NOTE,
  [`${KO_SEMI_PRE}\n${KO_BB_NOTE}`]: `${SEMI_PRE}\n${OLD_BB_NOTE}`,
  [KO_STOCK_NOTE]: STOCK_NOTE,
  '사실상 전 재산. 이후 볼밴 규칙(RSI<30 이후 볼밴 하단)을 이어서 실시.': DEFAULT_RULES.find((r) => r.id === 'semi-200w')!.note,
  '200일 이평선 밑에서 볼린저 밴드 하단 터치한 날 1주.': COMMON_BB_NOTE,
};

const CHECK_KO_EN: Record<string, string> = {
  '주가가 하락 추세다.': DEFAULT_COMMON_CHECKS[0],
  '200일선 터치 이후 정상화(일봉 이평선 정렬) 전이 아니다. (볼밴 규칙은 예외)': DEFAULT_COMMON_CHECKS[1],
  '우선순위를 확인했다: 반도체 > 나스닥.': DEFAULT_COMMON_CHECKS[2],
};

const TICKER_NAME_KO_EN: Record<string, string> = {
  '나스닥100 2배': 'Nasdaq-100 2x',
  '반도체 2배': 'Semiconductors 2x',
  'ISA · 나스닥100 2배': 'ISA · Nasdaq-100 2x',
  '단기채 (적립용)': 'Short-term T-bills (savings)',
};

export function migrateToEnglish(s: AppState): AppState {
  return {
    ...s,
    rules: s.rules.map((r) => ({
      ...r,
      name: RULE_NAME_KO_EN[r.name] ?? r.name,
      note: NOTE_KO_EN[r.note] ?? r.note,
    })),
    plans: s.plans.map((p) => ({ ...p, ruleName: RULE_NAME_KO_EN[p.ruleName] ?? p.ruleName })),
    commonChecks: s.commonChecks.map((c) => CHECK_KO_EN[c] ?? c),
    tickers: s.tickers.map((t) => ({ ...t, name: TICKER_NAME_KO_EN[t.name] ?? t.name })),
  };
}
