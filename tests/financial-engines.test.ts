// ============================================================
// Financial engines test suite — feasibility-study-app
// Tests for: src/lib/calculations.ts, src/lib/advanced-finance.ts,
//            src/lib/monte-carlo.ts
// Pure TypeScript — no external deps. Run with: bun test
// ============================================================
import { describe, test, expect } from 'bun:test';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import {
  calculateNPV,
  calculateIRR,
  calculateIRRDetailed,
  countSignChanges,
  calculatePayback,
  calculateROI,
  calculatePI,
  calculateMIRR,
  calculateDiscountedPayback,
  calculateWACC,
  calcNetCashFlow,
  calculateIndicators,
  numOr,
} from '../src/lib/calculations';

import {
  calculateAmortization,
  calculateTaxes,
  runScenarioAnalysis,
  calculateTornado,
  DEFAULT_SCENARIOS,
} from '../src/lib/advanced-finance';

import { runMonteCarlo } from '../src/lib/monte-carlo';

// ---------- shared fixtures ----------
const CF_SIMPLE = [-100, 60, 60];          // classic 2-year recovery
const RATE = 10;

// ============================================================
// 1) calculations.ts — core indicators
// ============================================================
describe('calculateNPV', () => {
  test('known analytic value (r=10%)', () => {
    // -100 + 60/1.1 + 60/1.21 = 4.13223...
    expect(calculateNPV(CF_SIMPLE, RATE)).toBeCloseTo(4.13223, 3);
  });

  test('zero rate reduces to simple sum', () => {
    expect(calculateNPV(CF_SIMPLE, 0)).toBe(20);
  });

  test('empty flows return 0', () => {
    expect(calculateNPV([], 10)).toBe(0);
  });

  test('higher rate lowers NPV for positive-tail flows', () => {
    const low = calculateNPV(CF_SIMPLE, 5);
    const high = calculateNPV(CF_SIMPLE, 20);
    expect(low).toBeGreaterThan(high);
  });
});

describe('calculateIRR', () => {
  test('exact root for [-100, 110] = 10%', () => {
    expect(calculateIRR([-100, 110]) as number).toBeCloseTo(10, 3);
  });

  test('root for [-100, 60, 60] and NPV(IRR)≈0', () => {
    const irr = calculateIRR(CF_SIMPLE) as number;
    expect(irr).toBeCloseTo(13.0646, 2);
    expect(calculateNPV(CF_SIMPLE, irr)).toBeCloseTo(0, 4);
  });

  test('no sign change returns null', () => {
    expect(calculateIRR([50, 60, 70])).toBeNull();
    expect(calculateIRR([-100, -50])).toBeNull();
  });

  test('too few flows returns null', () => {
    expect(calculateIRR([-100])).toBeNull();
    expect(calculateIRR([])).toBeNull();
  });
});

describe('calculatePayback', () => {
  test('crossing mid-year: [-100, 60, 60] → 1.6667', () => {
    expect(calculatePayback(CF_SIMPLE) as number).toBeCloseTo(1.66667, 3);
  });

  test('[-100, 30, 30, 30, 30] → 3.3333', () => {
    expect(calculatePayback([-100, 30, 30, 30, 30]) as number).toBeCloseTo(3.33333, 3);
  });

  test('never recovers → null', () => {
    expect(calculatePayback([-100, 10, 10])).toBeNull();
  });
});

describe('calculateROI / calculatePI', () => {
  test('ROI percent nets the initial investment (R3#1): (60-100)/100 = -40', () => {
    expect(calculateROI(60, 100)).toBe(-40);
    expect(calculateROI(150, 100)).toBe(50);
    expect(calculateROI(60, 0)).toBe(0);
  });

  test('PI = PV(future)/initial', () => {
    expect(calculatePI(CF_SIMPLE, RATE)).toBeCloseTo(1.041322, 3);
  });
});

describe('calculateMIRR (after indexOf fix)', () => {
  test('[-100, 110] finance=0 reinvest=0 → 10%', () => {
    // fv = 110, pv = -100, n = 1 → (110/100)^(1/1) - 1 = 10%
    expect(calculateMIRR([-100, 110], 0, 0) as number).toBeCloseTo(10, 4);
  });

  test('duplicate cash flows no longer double-count years', () => {
    // [-100, 50, 50]: fv = 50*1.1 + 50*1.1^0 = 105 (not 110)
    // MIRR = (105/100)^(1/2) - 1 = 2.4695%
    expect(calculateMIRR([-100, 50, 50], 10, 10) as number).toBeCloseTo(2.4695, 3);
  });

  test('missing sign change returns null', () => {
    expect(calculateMIRR([10, 20], 10, 10)).toBeNull();
  });
});

describe('calculateDiscountedPayback', () => {
  test('[-100, 60, 60] at 10% → 1.9167', () => {
    // cum: -100, -45.4545, +4.1322 → cross at i=2: fraction 0.91667 → 1 + 0.91667
    expect(calculateDiscountedPayback(CF_SIMPLE, RATE) as number).toBeCloseTo(1.91667, 3);
  });
});

describe('calculateWACC', () => {
  test('weighted average with tax shield', () => {
    // 0.6*15 + 0.4*10*(1-0.15) = 9 + 3.4 = 12.4
    expect(calculateWACC(600, 400, 15, 10, 0.15)).toBeCloseTo(12.4, 6);
  });

  test('zero capital → 0', () => {
    expect(calculateWACC(0, 0, 15, 10)).toBe(0);
  });
});

describe('calcNetCashFlow', () => {
  test('revenues minus costs with NaN safety', () => {
    expect(calcNetCashFlow({ year: 1, revenues: 500, costs: 200 })).toBe(300);
    expect(calcNetCashFlow({ year: 1, revenues: NaN, costs: 200 })).toBe(-200);
  });
});

describe('calculateIndicators — integration', () => {
  const viable = calculateIndicators({
    initialInvestment: 1000,
    discountRate: 10,
    yearsData: [
      { year: 1, revenues: 900, costs: 400 },
      { year: 2, revenues: 900, costs: 400 },
      { year: 3, revenues: 900, costs: 400 },
    ],
  });

  test('viability flags on NPV>0 and IRR>rate', () => {
    expect(viable.npv).toBeCloseTo(243.426, 2);
    expect(viable.irr as number).toBeGreaterThan(10);
    expect(viable.isViable).toBe(true);
  });

  test('structure: year 0 = -investment, cumulative ends positive', () => {
    expect(viable.netCashFlows[0]).toBe(-1000);
    expect(viable.netCashFlows.length).toBe(4);
    expect(viable.cumulativeCashFlows[3]).toBeCloseTo(500, 6);
  });

  test('payback exactly 2.0 for symmetric flows', () => {
    expect(viable.paybackPeriod as number).toBeCloseTo(2.0, 4);
  });

  test('ROI = (totalNetProfit - investment)/investment (R3#1)', () => {
    expect(viable.totalNetProfit).toBe(1500);
    expect(viable.roi).toBe(50); // (1500-1000)/1000 — was 150% before the fix
    expect(viable.averageAnnualProfit).toBe(500);
  });

  test('unviable project flags false', () => {
    const bad = calculateIndicators({
      initialInvestment: 1000,
      discountRate: 10,
      yearsData: [
        { year: 1, revenues: 500, costs: 400 },
        { year: 2, revenues: 500, costs: 400 },
        { year: 3, revenues: 500, costs: 400 },
      ],
    });
    expect(bad.npv).toBeLessThan(0);
    expect(bad.isViable).toBe(false);
  });
});

// ============================================================
// 2) advanced-finance.ts — amortization, taxes, scenarios, tornado
// ============================================================
describe('calculateAmortization', () => {
  const am = calculateAmortization(100000, 12, 1); // 12% annual, 1 year

  test('monthly payment matches annuity formula', () => {
    // PMT = 100000*0.01*(1.01^12)/((1.01^12)-1) ≈ 8884.88
    expect(am.monthlyPayment).toBeCloseTo(8884.88, 1);
  });

  test('schedule integrity: 12 rows, final balance ~0, principal fully repaid', () => {
    expect(am.schedule.length).toBe(12);
    // float residual ~1e-10 YER is immaterial → assert to 6 decimals (micro-YER)
    expect(am.schedule[11].balance).toBeCloseTo(0, 6);
    expect(am.schedule[11].cumulativePrincipal).toBeCloseTo(100000, 4);
  });

  test('totals: totalPayment = PMT*12, totalInterest = payments - principal', () => {
    expect(am.totalPayment).toBeCloseTo(am.monthlyPayment * 12, 4);
    expect(am.totalInterest).toBeCloseTo(am.monthlyPayment * 12 - 100000, 4);
    const sumInterest = am.schedule.reduce((s, r) => s + r.interest, 0);
    expect(sumInterest).toBeCloseTo(am.totalInterest, 2);
  });

  test('yearly summary aggregates correctly', () => {
    expect(am.yearlySummary.length).toBe(1);
    expect(am.yearlySummary[0].payment).toBeCloseTo(am.monthlyPayment * 12, 4);
    expect(am.yearlySummary[0].balanceEnd).toBeCloseTo(0, 6);
  });

  test('zero-interest loan pays principal evenly', () => {
    const zero = calculateAmortization(12000, 0, 1);
    expect(zero.monthlyPayment).toBe(1000);
    expect(zero.totalInterest).toBe(0);
  });

  test('invalid inputs short-circuit safely', () => {
    const bad = calculateAmortization(0, 12, 5);
    expect(bad.schedule.length).toBe(0);
    expect(bad.monthlyPayment).toBe(0);
  });
});

describe('calculateTaxes', () => {
  const t = calculateTaxes(100000, 60000, 5, 15, 0.7);

  test('VAT split: on sales, deductible on purchases, net payable', () => {
    expect(t.vatOnSales).toBeCloseTo(4761.9048, 3);
    expect(t.vatOnPurchases).toBeCloseTo(2000.0, 3);
    expect(t.vatNetPayable).toBeCloseTo(2761.9048, 3);
  });

  test('income tax on positive profit only', () => {
    expect(t.taxableIncome).toBe(40000);
    expect(t.incomeTax).toBe(6000);
    expect(t.netProfitAfterTax).toBe(34000);
  });

  test('effective rate blends VAT + income tax', () => {
    expect(t.effectiveTaxRate).toBeCloseTo(21.9048, 3);
  });

  test('loss case: no income tax, profit stays negative', () => {
    const loss = calculateTaxes(50000, 80000, 5, 15, 0.7);
    expect(loss.taxableIncome).toBe(0);
    expect(loss.incomeTax).toBe(0);
    expect(loss.netProfitAfterTax).toBe(-30000);
  });
});

describe('runScenarioAnalysis', () => {
  const years = [
    { year: 1, revenues: 900, costs: 400 },
    { year: 2, revenues: 900, costs: 400 },
    { year: 3, revenues: 900, costs: 400 },
  ];
  const analysis = runScenarioAnalysis(
    1000, years, 10, DEFAULT_SCENARIOS, calculateNPV, calculateIRR
  );

  test('three scenarios evaluated with adjusted flows', () => {
    expect(analysis.results.length).toBe(3);
    const realistic = analysis.results.find((r) => r.scenario.nameEn === 'Realistic')!;
    expect(realistic.npv).toBeCloseTo(243.426, 2);
    expect(realistic.totalRevenues).toBeCloseTo(2700, 6);
  });

  test('best/worst/base identification', () => {
    expect(analysis.bestCase!.scenario.nameEn).toBe('Optimistic');
    expect(analysis.worstCase!.scenario.nameEn).toBe('Pessimistic');
    expect(analysis.baseCase!.scenario.nameEn).toBe('Realistic');
    expect(analysis.bestCase!.npv).toBeGreaterThan(analysis.worstCase!.npv);
  });

  test('probability-weighted NPV and risk premium', () => {
    // 0.25*optimistic + 0.5*realistic + 0.25*pessimistic
    const opt = analysis.bestCase!.npv, pes = analysis.worstCase!.npv, base = analysis.baseCase!.npv;
    const expectedWeighted = 0.25 * opt + 0.5 * base + 0.25 * pes;
    expect(analysis.weightedNPV).toBeCloseTo(expectedWeighted, 6);
    expect(analysis.expectedValue).toBe(analysis.weightedNPV);
    expect(analysis.riskPremium).toBeCloseTo(base - analysis.weightedNPV, 6);
    expect(analysis.range).toBeCloseTo(opt - pes, 6);
  });
});

describe('calculateTornado', () => {
  const base = {
    initialInvestment: 1000,
    revenues: [500, 500, 500],
    costs: [200, 200, 200],
    discountRate: 10,
  };
  const variations = [
    { variable: 'revenues', variableAr: 'الإيرادات', lowFactor: 0.8, highFactor: 1.2 },
    { variable: 'costs', variableAr: 'التكاليف', lowFactor: 0.9, highFactor: 1.1 },
    { variable: 'discountRate', variableAr: 'معدل الخصم', lowFactor: 0.9, highFactor: 1.1 },
  ];
  const items = calculateTornado(base, calculateNPV, variations);

  test('returns items sorted by swing (descending)', () => {
    expect(items.length).toBe(3);
    for (let i = 1; i < items.length; i++) {
      expect(items[i - 1].swing).toBeGreaterThanOrEqual(items[i].swing);
    }
    expect(items[0].variable).toBe('revenues');
  });

  test('highest-impact variable normalized to 100%', () => {
    expect(items[0].impact).toBeCloseTo(100, 6);
    items.forEach((it) => expect(it.impact).toBeLessThanOrEqual(100.0001));
  });

  test('low/high values ordered correctly for flow variables', () => {
    const rev = items.find((i) => i.variable === 'revenues')!;
    expect(rev.lowValue).toBeLessThan(rev.highValue);
    expect(rev.baseValue).toBeCloseTo(calculateNPV([-1000, 300, 300, 300], 10), 6);
  });

  test('discount-rate branch inverts rate effect (higher rate → lower NPV)', () => {
    const dr = items.find((i) => i.variable === 'discountRate')!;
    expect(dr.lowValue).toBeLessThan(dr.highValue);
  });
});

// ============================================================
// 3) monte-carlo.ts — deterministic + statistical invariants
// ============================================================
describe('runMonteCarlo', () => {
  const baseInputs = {
    initialInvestment: 1000,
    yearsData: [
      { year: 1, revenues: 900, costs: 400 },
      { year: 2, revenues: 900, costs: 400 },
      { year: 3, revenues: 900, costs: 400 },
    ],
    discountRate: 10,
  };

  test('zero volatility degenerates to deterministic NPV', () => {
    const res = runMonteCarlo({ ...baseInputs, revenueVolatility: 0, costVolatility: 0, iterations: 500 });
    // every trial identical → mean/min/max/percentiles all equal analytic NPV
    const analytic = calculateNPV([-1000, 500, 500, 500], 10);
    expect(res.npvMean).toBeCloseTo(analytic, 6);
    expect(res.npvStd).toBeCloseTo(0, 6);
    expect(res.npvMin).toBeCloseTo(res.npvMax, 6);
    expect(res.npvP5).toBeCloseTo(analytic, 6);
    expect(res.probNPVPositive).toBe(1);
    expect(res.riskAdjustedNPV).toBeCloseTo(analytic, 6);
  });

  test('risk metrics are internally consistent', () => {
    const res = runMonteCarlo({ ...baseInputs, revenueVolatility: 0.2, costVolatility: 0.1, iterations: 2000 });
    expect(res.var95).toBe(res.npvP5);
    expect(res.cvar95).toBe(res.expectedShortfall);
    expect(res.riskAdjustedNPV).toBeCloseTo(res.npvMean - 1.65 * res.npvStd, 6);
  });

  test('statistical ordering of percentiles and bounds', () => {
    const res = runMonteCarlo({ ...baseInputs, revenueVolatility: 0.2, costVolatility: 0.1, iterations: 2000 });
    expect(res.npvP5).toBeLessThanOrEqual(res.npvP25);
    expect(res.npvP25).toBeLessThanOrEqual(res.npvP75);
    expect(res.npvP75).toBeLessThanOrEqual(res.npvP95);
    expect(res.npvMin).toBeLessThanOrEqual(res.npvMean);
    expect(res.npvMean).toBeLessThanOrEqual(res.npvMax);
    expect(res.expectedShortfall).toBeLessThanOrEqual(res.npvMean);
    expect(res.probNPVPositive).toBeGreaterThanOrEqual(0);
    expect(res.probNPVPositive).toBeLessThanOrEqual(1);
  });

  test('distribution has 20 bins and counts ALL iterations (last bin inclusive, R2#12)', () => {
    const res = runMonteCarlo({ ...baseInputs, revenueVolatility: 0.2, costVolatility: 0.1, iterations: 1000 });
    expect(res.distribution.length).toBe(20);
    const total = res.distribution.reduce((s, b) => s + b.count, 0);
    expect(total).toBe(1000); // the maximum value is no longer dropped
  });

  test('sample paths start at -investment and capped at 50', () => {
    const res = runMonteCarlo({ ...baseInputs, revenueVolatility: 0.2, costVolatility: 0.1, iterations: 300 });
    expect(res.samplePaths.length).toBe(50);
    res.samplePaths.forEach((p) => {
      expect(p[0]).toBe(-1000);
      expect(p.length).toBe(4); // t0 + 3 years
    });
  });

  test('statistical mean stays near analytic base case (loose band)', () => {
    const res = runMonteCarlo({ ...baseInputs, revenueVolatility: 0.2, costVolatility: 0.1, iterations: 2000 });
    expect(Math.abs(res.npvMean - 243.426)).toBeLessThan(150);
  });

  test('same seed reproduces identical results bit-for-bit (R2#12)', () => {
    const a = runMonteCarlo({ ...baseInputs, revenueVolatility: 0.2, costVolatility: 0.1, iterations: 500, seed: 42 });
    const b = runMonteCarlo({ ...baseInputs, revenueVolatility: 0.2, costVolatility: 0.1, iterations: 500, seed: 42 });
    expect(a.npvMean).toBe(b.npvMean);
    expect(a.npvStd).toBe(b.npvStd);
    expect(a.npvMin).toBe(b.npvMin);
    expect(a.npvMax).toBe(b.npvMax);
    expect(a.npvP5).toBe(b.npvP5);
    expect(a.npvP95).toBe(b.npvP95);
    expect(a.probNPVPositive).toBe(b.probNPVPositive);
  });

  test('different seeds draw different samples', () => {
    const a = runMonteCarlo({ ...baseInputs, revenueVolatility: 0.2, costVolatility: 0.1, iterations: 500, seed: 42 });
    const c = runMonteCarlo({ ...baseInputs, revenueVolatility: 0.2, costVolatility: 0.1, iterations: 500, seed: 7 });
    expect(a.npvMean).not.toBe(c.npvMean);
  });

  test('no seed → still runs (Math.random path preserved)', () => {
    const res = runMonteCarlo({ ...baseInputs, revenueVolatility: 0.2, costVolatility: 0.1, iterations: 200 });
    expect(Number.isFinite(res.npvMean)).toBe(true);
    expect(res.distribution.reduce((s, b) => s + b.count, 0)).toBe(200);
  });

  test('zero volatility → single degenerate bin holding every trial', () => {
    const res = runMonteCarlo({ ...baseInputs, revenueVolatility: 0, costVolatility: 0, iterations: 500 });
    expect(res.distribution.length).toBe(1);
    expect(res.distribution[0].count).toBe(500);
    expect(res.distribution[0].npv).toBeCloseTo(res.npvMin, 6);
  });
});

// ============================================================
// 4) v1.1.0 review fixes — IRR convergence & warnings (R2#5)
// ============================================================
describe('calculateIRRDetailed — convergence, bracketing, warnings (R2#5)', () => {
  test('reviewer case [-1000, 6, -37.3]: no verified root → null (was 11,162%)', () => {
    const res = calculateIRRDetailed([-1000, 6, -37.3]);
    expect(res.rate).toBeNull();
    expect(res.converged).toBe(false);
    expect(res.method).toBe('none');
    expect(res.signChanges).toBe(2);
    expect(res.multipleRootsWarning).toBe(true);
    expect(calculateIRR([-1000, 6, -37.3])).toBeNull();
  });

  test('multiple roots [-100, 230, -132] → verified 10% + warning flag', () => {
    const res = calculateIRRDetailed([-100, 230, -132]);
    expect(res.rate).toBeCloseTo(10, 6);
    expect(res.converged).toBe(true);
    expect(res.multipleRootsWarning).toBe(true);
    expect(calculateNPV([-100, 230, -132], res.rate as number)).toBeCloseTo(0, 8);
  });

  test('loss-making project: negative IRR found and verified via bracketing', () => {
    const flows = [-1000, 100, 100, 100, 100, 100];
    const res = calculateIRRDetailed(flows);
    expect(res.rate).not.toBeNull();
    expect(res.rate as number).toBeLessThan(0);
    expect(res.converged).toBe(true);
    expect(calculateNPV(flows, res.rate as number)).toBeCloseTo(0, 6);
  });

  test('stress: every returned rate satisfies |NPV(IRR)| ≈ 0 (200 seeded flows)', () => {
    let s = 123456789;
    const rand = () => {
      s = (s * 1103515245 + 12345) % 2147483648;
      return s / 2147483648;
    };
    let rootsFound = 0;
    for (let k = 0; k < 200; k++) {
      const n = 3 + Math.floor(rand() * 6);
      const flows: number[] = [-500 - rand() * 1500];
      for (let t = 0; t < n; t++) flows.push(rand() * 1400 - 200);
      const res = calculateIRRDetailed(flows);
      if (res.rate !== null) {
        rootsFound++;
        expect(res.converged).toBe(true);
        const scale = Math.max(1, ...flows.map((v) => Math.abs(v)));
        expect(Math.abs(calculateNPV(flows, res.rate))).toBeLessThan(2e-6 * scale);
      }
    }
    expect(rootsFound).toBeGreaterThan(0);
  });

  test('countSignChanges ignores zeros (Norstrom precondition)', () => {
    expect(countSignChanges([-1, 0, 2, 0, -3])).toBe(2);
    expect(countSignChanges([-1, -2, 3])).toBe(1);
    expect(countSignChanges([1, 2, 3])).toBe(0);
    expect(countSignChanges([-1000, 6, -37.3])).toBe(2);
  });
});

// ============================================================
// 5) v1.1.0 review fixes — zero discount rate (R2#4)
// ============================================================
describe('calculateIndicators — zero discount rate honoured (R2#4)', () => {
  const flows3x500 = [
    { year: 1, revenues: 500, costs: 0 },
    { year: 2, revenues: 500, costs: 0 },
    { year: 3, revenues: 500, costs: 0 },
  ];

  test('reviewer case: investment 1000, 3×500 at 0% → NPV = 500 (was 243.43)', () => {
    const z = calculateIndicators({ initialInvestment: 1000, discountRate: 0, yearsData: flows3x500 });
    expect(z.npv).toBeCloseTo(500, 6);
    expect(z.isViable).toBe(true);
    expect(z.equityNpv).toBeCloseTo(500, 6);
  });

  test('missing discount rate still defaults to 10%', () => {
    const d = calculateIndicators({ initialInvestment: 1000, yearsData: flows3x500 });
    expect(d.npv).toBeCloseTo(243.426, 2);
  });
});

// ============================================================
// 6) v1.1.0 review fixes — equity view: loans & taxes (R2#6)
// ============================================================
describe('calculateIndicators — equity view: loans & taxes (R2#6)', () => {
  const flows3x500 = [
    { year: 1, revenues: 500, costs: 0 },
    { year: 2, revenues: 500, costs: 0 },
    { year: 3, revenues: 500, costs: 0 },
  ];

  test('no loan, no tax → equity view identical to project view', () => {
    const p = calculateIndicators({ initialInvestment: 1000, discountRate: 10, yearsData: flows3x500 });
    expect(p.equityNpv).toBeCloseTo(p.npv, 9);
    expect(p.equityIrr).toBeCloseTo(p.irr as number, 6);
    expect(p.totalDebtService).toBe(0);
    expect(p.totalInterestPaid).toBe(0);
    expect(p.totalTaxPaid).toBe(0);
  });

  test('reviewer case: loan 800 @30% for 3y now moves the equity view', () => {
    const L = calculateIndicators({
      initialInvestment: 1000, loans: 800, interestRate: 30, loanPeriod: 3,
      discountRate: 10, yearsData: flows3x500,
    });
    expect(L.npv).toBeCloseTo(243.43, 1);            // project view stays unlevered by design
    expect(L.equityNpv).toBeCloseTo(29.95, 1);       // levered view reflects financing cost
    expect(L.equityNpv).toBeLessThan(L.npv);
    expect(L.equityCashFlows[0]).toBeCloseTo(-200, 6); // equity share at t0 = 1000 - 800
    expect(L.totalDebtService).toBeGreaterThan(800);   // principal + 30% interest
    expect(L.totalInterestPaid).toBeCloseTo(422.61, 1);
    expect(L.equityIrr as number).toBeLessThan(L.irr as number);
    expect(L.warnings.length).toBe(0);
  });

  test('income tax 15% enters the equity cash flows', () => {
    const T = calculateIndicators({ initialInvestment: 1000, taxRate: 15, discountRate: 10, yearsData: flows3x500 });
    expect(T.totalTaxPaid).toBeCloseTo(225, 6);      // 15% × (500 × 3)
    expect(T.equityNpv).toBeCloseTo(56.91, 1);
    expect(T.equityNpv).toBeLessThan(T.npv);
    expect(T.equityCashFlows[2]).toBeCloseTo(500 - 75, 6); // year 2: 500 - 75 tax
  });

  test('loan with explicitly 0% interest keeps interest at zero (no silent 5%)', () => {
    const Z = calculateIndicators({
      initialInvestment: 1000, loans: 600, interestRate: 0, loanPeriod: 2,
      discountRate: 10, yearsData: flows3x500,
    });
    expect(Z.totalInterestPaid).toBe(0);
    expect(Z.totalDebtService).toBeCloseTo(600, 6);  // principal only
    expect(Z.equityCashFlows[0]).toBeCloseTo(-400, 6);
  });
});

// ============================================================
// 7) v1.1.0 review fixes — negative-NPV robustness (R3#5)
// ============================================================
describe('negative-NPV project robustness (R3#5)', () => {
  const bad = calculateIndicators({
    initialInvestment: 1000, discountRate: 10,
    yearsData: [
      { year: 1, revenues: 100, costs: 0 },
      { year: 2, revenues: 100, costs: 0 },
      { year: 3, revenues: 100, costs: 0 },
      { year: 4, revenues: 100, costs: 0 },
      { year: 5, revenues: 100, costs: 0 },
    ],
  });

  test('NPV negative, PI < 1, viability false', () => {
    expect(bad.npv).toBeCloseTo(-620.92, 1);
    expect(bad.profitabilityIndex).toBeLessThan(1);
    expect(bad.isViable).toBe(false);
  });

  test('payback never reached → null in simple and discounted views', () => {
    expect(bad.paybackPeriod).toBeNull();
    expect(bad.discountedPaybackPeriod).toBeNull();
  });

  test('negative IRR is found, verified and below the discount rate', () => {
    expect(bad.irr).not.toBeNull();
    expect(bad.irr as number).toBeCloseTo(-19.40, 1);
    expect(bad.irr as number).toBeLessThan(10);
    expect(bad.irrConverged).toBe(true);
    expect(calculateNPV(bad.netCashFlows, bad.irr as number)).toBeCloseTo(0, 5);
  });

  test('ROI of a never-recovering project is negative', () => {
    // totalNetProfit = 500, investment = 1000 → (500-1000)/1000 = -50%
    expect(bad.totalNetProfit).toBe(500);
    expect(bad.roi).toBe(-50);
  });
});

// ============================================================
// 8) Cross-verification against the independent Python reference
//    (R2#7: recompute script in repo — R1#3: external verification)
// ============================================================
describe('cross-verification vs independent Python reference (R2#7 + R1#3)', () => {
  const refPath = new URL('../verification/reference_outputs.json', import.meta.url).pathname;
  let ref: {
    meta: { generator: string };
    cases: Array<{
      name: string;
      cashFlows: number[];
      discountRate: number;
      financeRate: number;
      reinvestRate: number;
      roiProfit: number | null;
      roiInvestment: number | null;
      expected: {
        npv: number | null;
        irr: number | null;
        payback: number | null;
        mirr: number | null;
        roi: number | null;
      };
    }>;
  } | null = null;
  try {
    ref = JSON.parse(readFileSync(refPath, 'utf8'));
  } catch {
    ref = null;
  }

  test('reference_outputs.json exists with >= 8 cases', () => {
    expect(ref).not.toBeNull();
    expect(ref!.cases.length).toBeGreaterThanOrEqual(8);
  });

  test('TS engines match the independent Python reference on every case', () => {
    expect(ref).not.toBeNull();
    for (const c of ref!.cases) {
      const flows = c.cashFlows;
      if (c.expected.npv !== null) {
        expect(calculateNPV(flows, c.discountRate)).toBeCloseTo(c.expected.npv, 4);
      }
      if (c.expected.irr !== null) {
        const irr = calculateIRR(flows);
        expect(irr).not.toBeNull();
        expect(irr as number).toBeCloseTo(c.expected.irr, 3);
        expect(Math.abs(calculateNPV(flows, irr as number))).toBeLessThan(1e-3);
      } else {
        expect(calculateIRR(flows)).toBeNull();
      }
      if (c.expected.payback !== null) {
        expect(calculatePayback(flows)).toBeCloseTo(c.expected.payback, 4);
      } else {
        expect(calculatePayback(flows)).toBeNull();
      }
      if (c.expected.mirr !== null) {
        expect(calculateMIRR(flows, c.financeRate, c.reinvestRate)).toBeCloseTo(c.expected.mirr, 4);
      }
      if (c.expected.roi !== null && c.roiInvestment) {
        expect(calculateROI(c.roiProfit as number, c.roiInvestment)).toBeCloseTo(c.expected.roi, 4);
      }
    }
  });
});

// ============================================================
// 5) Caller-level zero-rate guard (R2#4)
//    calculateIndicators honours discountRate = 0 via numOr(),
//    but the bug can re-enter through call sites that coerce
//    with `Number(x) || 10` (0 is falsy → silently becomes 10%).
//    This guard fails the build if that pattern returns to src/.
// ============================================================
function walkSrc(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) out.push(...walkSrc(p));
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

describe('caller-level zero-rate guard (R2#4)', () => {
  test('no src file coerces discountRate with || 10 / || 12 (would silence 0%)', () => {
    const offenders: string[] = [];
    const badPatterns: RegExp[] = [
      /discountRate\)\s*\|\|\s*(?:10|12|0\.1)/, // Number(eco.discountRate) || 10
      /discountRate\s*\|\|\s*(?:10|12|0\.1)/,   // eco.discountRate || 10 (bare)
      /discountRate'\]\s*\|\|/,                 // row['discountRate'] || … (must use ??)
    ];
    for (const f of walkSrc(join(process.cwd(), 'src'))) {
      const text = readFileSync(f, 'utf8');
      for (const re of badPatterns) {
        if (re.test(text)) {
          offenders.push(`${f} :: ${re}`);
          break;
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  test('numOr is exported and honours 0 / rejects non-finite', () => {
    expect(numOr(0, 10)).toBe(0);
    expect(numOr('0', 10)).toBe(0);
    expect(numOr(undefined, 10)).toBe(10);
    expect(numOr(null, 10)).toBe(10);
    expect(numOr(NaN, 10)).toBe(10);
    expect(numOr('', 10)).toBe(10);
    expect(numOr('2.5', 10)).toBe(2.5);
  });
});
