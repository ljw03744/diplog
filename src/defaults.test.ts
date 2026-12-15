import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, initialState, migrateRules, RULES_REV } from './defaults';
import type { AppState, Plan, Rule } from './types';

// 예전 데이터에는 지금 타입에 없는 '나스닥' 그룹 값이 들어 있다
type OldGroup = Rule['group'] | '나스닥';
const rule = (id: string, group: OldGroup, over: Partial<Rule> = {}): Rule =>
  ({ id, name: id, group, type: 'split', percent: 15, days: 5, sharesPerDay: 0, note: '', ...over }) as Rule;
const bb = (id: string, group: OldGroup): Rule => rule(id, group, { name: 'Lower BB after RSI<30', type: 'signal', percent: 2, days: 0, note: 'old note' });

/** rev 1 시절 데이터: 나스닥·반도체 규칙이 따로, 하루 1주 공통 규칙, 2% 볼밴 */
function oldState(): AppState {
  const s = initialState();
  return {
    ...s,
    rules: [
      rule('ndx-2', '나스닥'),
      bb('ndx-bb', '나스닥'),
      rule('semi-2', '반도체'),
      rule('semi-3', '반도체', { percent: 30 }), // 사용자가 바꾼 반도체 규칙
      bb('semi-bb', '반도체'),
      rule('semi-200w', '반도체', { percent: 70, days: 1 }),
      { id: 'common-bb-1', name: 'Below 200-day · lower BB · 1 share', group: '공통', type: 'fixed', percent: 0, days: 0, sharesPerDay: 1, note: '' },
      rule('mine', '개별', { type: 'signal', percent: 2, days: 0 }),
    ],
    settings: { ...s.settings, rulesRev: 1 },
  };
}

/** rev 7(2026-12-15) 변경 기록을 뺀 것: 예전 개정 테스트가 자기 기록만 세도록 */
const pre7 = (s: AppState) => s.logs.filter((l) => !l.reason.includes('Dec 15, 2026'));

describe('default rules', () => {
  it('are ETF + semis-only 200-week + individual stocks, with a 5% lower-BB rule and no 1-share rule', () => {
    expect([...new Set(DEFAULT_RULES.map((r) => r.group))]).toEqual(['ETF', '반도체', '개별']);
    expect(DEFAULT_RULES.filter((r) => r.group === '반도체').map((r) => r.id)).toEqual(['semi-200w']);
    const bbRules = DEFAULT_RULES.filter((r) => r.type === 'signal');
    expect(bbRules.map((r) => [r.group, r.percent])).toEqual([['ETF', 5]]);
    expect(DEFAULT_RULES.some((r) => r.type === 'fixed')).toBe(false);
  });
});

describe('BB-dip', () => {
  it('is the default name for the 5% lower-band rule', () => {
    expect(DEFAULT_RULES.find((r) => r.type === 'signal')?.name).toBe('BB-dip');
  });

  it('old data is renamed once, plans too, and it is logged', () => {
    const s0 = oldState();
    s0.plans = [{ ruleType: 'signal', ruleName: 'Lower BB after RSI<30' } as AppState['plans'][number]];
    const s = migrateRules(s0, 3);
    expect(s.rules.find((r) => r.id === 'ndx-bb')?.name).toBe('BB-dip');
    expect(s.rules.find((r) => r.id === 'ndx-bb')?.note).toMatch(/3% of your cash balance at that moment/);
    expect(s.plans[0].ruleName).toBe('BB-dip');
    expect(s.logs.some((l) => l.detail.includes('→ BB-dip'))).toBe(true);
  });
});

describe('migrateRules', () => {
  it('from rev 1: 3% lower BB, no 1-share rule, Nasdaq → ETF, duplicate semis rules removed', () => {
    const s = migrateRules(oldState(), 1);
    const byId = (id: string) => s.rules.find((r) => r.id === id);
    expect(byId('ndx-bb')).toMatchObject({ group: 'ETF', percent: 5 });
    expect(byId('ndx-2')?.group).toBe('ETF');
    expect(byId('ndx-2')?.note).toMatch(/Semis: only after/);
    expect(byId('semi-2')).toBeUndefined();
    expect(byId('semi-bb')).toBeUndefined();
    expect(byId('semi-3')).toMatchObject({ group: '반도체', percent: 30 }); // 다르게 바꾼 건 '반도체만'으로 남김
    expect(byId('semi-200w')?.group).toBe('반도체');
    expect(byId('common-bb-1')).toBeUndefined();
    expect(byId('mine')?.percent).toBe(2);
    expect(s.logs.every((l) => l.reason.length >= 10)).toBe(true);
    expect(s.logs.some((l) => l.label === 'Rule groups')).toBe(true);
    expect(s.settings.rulesRev).toBe(RULES_REV);
  });

  it('from rev 2: merges groups and renames to BB-dip, keeps the %', () => {
    const s = migrateRules({ ...oldState(), logs: [] }, 2);
    expect(s.rules.find((r) => r.id === 'ndx-bb')?.percent).toBe(2);
    expect(pre7(s).map((l) => l.label).sort()).toEqual(['Rule groups', '[ETF] BB-dip']);
  });

  it('runs only once', () => {
    const once = migrateRules(oldState(), 1);
    expect(migrateRules(once, once.settings.rulesRev)).toBe(once);
  });

  it('leaves a lower-BB rule the user already changed', () => {
    const s = oldState();
    s.rules[1] = { ...s.rules[1], percent: 4 };
    expect(migrateRules(s, 1).rules.find((r) => r.id === 'ndx-bb')?.percent).toBe(4);
  });
});

describe('rev 5 (Dec 1, 2026)', () => {
  const rev4State = (bbPercent: number): AppState => {
    const s = initialState();
    return {
      ...s,
      logs: [],
      rules: [
        rule('etf-1', 'ETF', { name: '20-day MA touch', percent: 5, days: 1, note: 'Semis: only after the semiconductor index has broken below its 20-week MA.' }),
        rule('etf-bb', 'ETF', {
          name: 'BB-dip',
          type: 'signal',
          percent: bbPercent,
          days: 0,
          note: 'Changed Nov 21, 2026: 3% per signal (was 2%). Sized by amount now, not 1 share a day.\nEach buy is 3% of your cash balance at that moment, so buys get smaller as cash goes down.',
        }),
        rule('stock-1', '개별', { name: '20-day MA touch', percent: 10, days: 1 }), // 사용자가 바꾼 20일선 규칙
      ],
      settings: { ...s.settings, rulesRev: 4 },
    };
  };

  it('default BB-dip note says 5% and the 20-day rules are optional', () => {
    const bbRule = DEFAULT_RULES.find((r) => r.type === 'signal')!;
    expect(bbRule.note).toMatch(/5% of your cash balance at that moment/);
    expect(bbRule.note).not.toMatch(/3% per signal \(was 2%\)/);
    expect(bbRule.note).not.toMatch(/5-day MA/);
    expect(DEFAULT_RULES.filter((r) => r.name === '20-day MA touch').every((r) => /Optional/.test(r.note))).toBe(true);
    expect(DEFAULT_RULES.filter((r) => r.name === '50-day MA touch').some((r) => /Optional/.test(r.note))).toBe(false);
  });

  it('moves a 3% BB-dip to 5%, rewrites its note, tags the default 20-day rule, and logs both', () => {
    const s = migrateRules(rev4State(3), 4);
    const bbRule = s.rules.find((r) => r.id === 'etf-bb')!;
    expect(bbRule.percent).toBe(5);
    expect(bbRule.note).toMatch(/5% of your cash balance at that moment/);
    expect(bbRule.note).toMatch(/was 3%/);
    expect(bbRule.note).not.toMatch(/3% of your cash balance|was 2%/);
    expect(s.rules.find((r) => r.id === 'etf-1')?.note).toMatch(/Semis: only after[\s\S]*Optional/);
    expect(pre7(s)).toHaveLength(2);
    expect(s.settings.rulesRev).toBe(RULES_REV);
  });

  it('drops the old "5-day MA at its lowest" condition from the BB-dip note, even when the % was changed', () => {
    const OLD = 'Below the 200-day MA, after RSI has dropped under 30 at least once: the 5-day MA is at its lowest and price touches the lower Bollinger Band. Buy on every day that meets this.';
    const s0 = rev4State(4);
    s0.rules = s0.rules.map((r) => (r.id === 'etf-bb' ? { ...r, note: `Semis: only after the semiconductor index has broken below its 20-week MA.\n${OLD}` } : r));
    const s = migrateRules(s0, 4);
    const bbRule = s.rules.find((r) => r.id === 'etf-bb')!;
    expect(bbRule.percent).toBe(4);
    expect(bbRule.note).not.toMatch(/5-day MA/);
    expect(bbRule.note).toMatch(/Semis: only after[\s\S]*price touches the lower Bollinger Band/);
    expect(s.logs.some((l) => l.detail.includes('5-day MA'))).toBe(true);
  });

  it('leaves a BB-dip % or 20-day rule the user changed', () => {
    const s = migrateRules(rev4State(4), 4);
    expect(s.rules.find((r) => r.id === 'etf-bb')?.percent).toBe(4);
    expect(s.rules.find((r) => r.id === 'stock-1')?.note).toBe('');
    expect(pre7(s)).toHaveLength(1); // ETF 20일선 메모만
  });
});

describe('rev 6: in-progress BB-dip plans', () => {
  const plan = (id: string, over: Partial<Plan> = {}): Plan => ({
    id,
    tickerId: 't1',
    ruleId: 'etf-bb',
    ruleName: 'BB-dip',
    ruleType: 'signal',
    sizing: 'amount',
    percent: 3,
    days: 0,
    seed: 1000,
    seedCurrency: 'USD',
    fxRate: 1,
    price: 0,
    amount: 30,
    totalQty: 0,
    dailyQty: 0,
    remainder: 0,
    remainderDone: false,
    entries: [],
    status: 'active',
    createdAt: '2026-11-25T00:00:00.000Z',
    endedAt: null,
    ...over,
  });

  it('moves an active 3% BB-dip plan to 5% and logs it on the plan; leaves ended, changed or other plans', () => {
    const s0: AppState = {
      ...initialState(),
      logs: [],
      plans: [
        plan('live'),
        plan('ended', { status: 'stopped', endedAt: '2026-11-30T00:00:00.000Z' }),
        plan('mine', { percent: 4 }),
        plan('split', { ruleName: '50-day MA touch', ruleType: 'split', percent: 3, days: 5 }),
      ],
      settings: { ...initialState().settings, rulesRev: 5 },
    };
    const s = migrateRules(s0, 5);
    const pct = (id: string) => s.plans.find((p) => p.id === id)?.percent;
    expect([pct('live'), pct('ended'), pct('mine'), pct('split')]).toEqual([5, 3, 4, 3]);
    expect(s.logs).toHaveLength(1);
    expect(s.logs[0].planId).toBe('live');
    expect(s.settings.rulesRev).toBe(RULES_REV);
  });
});

describe('rev 7: NVDA plan cleanup', () => {
  const nvdaPlan = (id: string, createdAt: string): Plan => ({
    id,
    tickerId: 'nvda',
    ruleId: 'stock-2',
    ruleName: '50-day MA touch',
    ruleType: 'split',
    sizing: 'amount',
    percent: 15,
    days: 5,
    seed: 2000,
    seedCurrency: 'USD',
    fxRate: 1,
    price: 0,
    amount: 300,
    totalQty: 0,
    dailyQty: 0,
    remainder: 0,
    remainderDone: false,
    entries: [],
    status: 'active',
    createdAt,
    endedAt: null,
  });
  const base = (plans: Plan[]): AppState => {
    const s = initialState();
    return {
      ...s,
      logs: [],
      cash: { ISA: null, 직투: 1000, updatedAt: null },
      tickers: [...s.tickers, { id: 'nvda', symbol: 'NVDA', name: 'NVIDIA', currency: 'USD', account: '직투', group: '개별' }],
      plans,
      settings: { ...s.settings, rulesRev: 6 },
    };
  };

  it("deletes last week's NVDA split plan and records 3 shares at $130 on its trade day, cash untouched", () => {
    const s = migrateRules(base([nvdaPlan('nv', '2026-12-09T02:00:00.000Z')]), 6);
    expect(s.plans).toHaveLength(0);
    const buy = s.logs.find((l) => l.kind === 'off-rule');
    expect(buy?.buy).toMatchObject({ tickerId: 'nvda', qty: 3, price: 130 });
    expect(buy?.buy?.date).toMatch(/^2026-12-0[89]$/);
    expect(s.logs.some((l) => l.kind === 'delete' && l.planId === 'nv')).toBe(true);
    expect(s.cash.직투).toBe(1000);
  });

  it('changes nothing when there is no single match', () => {
    const two = migrateRules(base([nvdaPlan('a', '2026-12-08T02:00:00.000Z'), nvdaPlan('b', '2026-12-10T02:00:00.000Z')]), 6);
    expect(two.plans).toHaveLength(2);
    expect(two.logs).toHaveLength(0);
    const old = migrateRules(base([nvdaPlan('c', '2026-11-20T02:00:00.000Z')]), 6);
    expect(old.plans).toHaveLength(1);
  });
});

describe('rev 7: week MA rules', () => {
  const pick = (rules: Rule[], group: string) => rules.filter((r) => r.group === group).map((r) => `${r.name} ${r.percent}/${r.days}`);

  it('defaults: ETF and stocks get 100/200-week rules over 5 days, semis 200-week is 70% over 5 days, stocks have no BB-dip', () => {
    expect(pick(DEFAULT_RULES, 'ETF')).toEqual([
      '20-day MA touch 5/1',
      '50-day MA touch 15/5',
      '100-day MA touch 20/5',
      '200-day MA touch 25/5',
      '100-week MA touch 40/5',
      '200-week MA touch 50/5',
      'BB-dip 5/0',
    ]);
    expect(pick(DEFAULT_RULES, '반도체')).toEqual(['200-week MA touch 70/5']);
    expect(pick(DEFAULT_RULES, '개별')).toEqual([
      '20-day MA touch 5/1',
      '50-day MA touch 15/5',
      '100-day MA touch 20/5',
      '200-day MA touch 25/5',
      '100-week MA touch 20/5',
      '200-week MA touch 30/5',
    ]);
  });

  it('migrates rev 6 data: adds week rules after the split rules, stretches semis 200-week, removes the stock RSI rule', () => {
    const s0 = initialState();
    const rules: Rule[] = [
      ...DEFAULT_RULES.filter((r) => !r.name.includes('-week')),
      { ...DEFAULT_RULES.find((r) => r.id === 'semi-200w')!, days: 1, note: 'Precondition\nEssentially all-in. Afterwards, keep going with the ETF BB-dip rule.' },
      rule('stock-bb', '개별', { name: 'BB-dip', type: 'signal', percent: 5, days: 0, note: 'after RSI has dropped under 30' }),
    ];
    const s = migrateRules({ ...s0, logs: [], rules, settings: { ...s0.settings, rulesRev: 6 } }, 6);
    expect(pick(s.rules, 'ETF').slice(4)).toEqual(['100-week MA touch 40/5', '200-week MA touch 50/5', 'BB-dip 5/0']);
    expect(pick(s.rules, '개별')).toEqual(pick(DEFAULT_RULES, '개별'));
    const semi = s.rules.find((r) => r.id === 'semi-200w')!;
    expect([semi.percent, semi.days]).toEqual([70, 5]);
    expect(semi.note).toMatch(/spread over 5 days/);
    expect(s.logs.filter((l) => l.kind === 'rule-delete')).toHaveLength(1);
    expect(new Set(s.rules.map((r) => r.id)).size).toBe(s.rules.length);
    // 다시 돌려도 더하지 않는다
    expect(migrateRules({ ...s, logs: [] }, 6).rules).toHaveLength(s.rules.length);
  });
});
