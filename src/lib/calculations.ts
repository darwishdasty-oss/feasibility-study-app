// حسابات المؤشرات المالية والاقتصادية
// جميع المبالغ بالريال اليمني
//
// Engine revisions for v1.1.0 (SoftwareX SOFTX-D-26-01641R1 review round):
//  1. discountRate = 0 is honoured (was silently replaced by 10%)      [Reviewer 2, point 4]
//  2. IRR: Newton-Raphson result is verified against NPV(IRR)=0;
//     a bracketing/bisection fallback covers divergent cases;
//     multiple-sign-change flows raise a warning. A non-converged
//     iterate is never returned as a valid rate.                        [Reviewer 2, point 5]
//  3. ROI nets the initial investment out of the total profit.          [Reviewer 3, point 1]
//  4. Equity (levered) view: loan disbursement, debt service and an
//     optional income tax enter an explicit equity cash-flow stream
//     with its own NPV/IRR. The project view remains unlevered
//     (financing-neutral) by design, and both views are reported.       [Reviewer 2, point 6]

import { calculateAmortization } from './advanced-finance';

export interface YearRow {
  year: number;
  revenues: number;
  costs: number;
}

export interface FinancialInputs {
  initialInvestment: number;
  fixedAssets: number;
  workingCapital: number;
  operatingCosts: number;
  loans: number;
  interestRate: number;
  loanPeriod: number;
  yearsData: YearRow[];
  discountRate: number;
  /** نسبة ضريبة الدخل % (اختياري - افتراضي 0) — تدخل في منظور الملكية */
  taxRate?: number;
}

export type IRRWarningCode = 'MULTIPLE_IRR' | 'IRR_NOT_CONVERGED' | 'EQUITY_IRR_NOT_CONVERGED';

export interface CalculatedIndicators {
  netCashFlows: number[]; // التدفق النقدي لكل سنة (يشمل الاستثمار الأولي في السنة 0)
  cumulativeCashFlows: number[];
  totalRevenues: number;
  totalCosts: number;
  totalNetProfit: number;
  paybackPeriod: number | null; // بالسنوات
  discountedPaybackPeriod: number | null; // فترة الاسترداد المخصومة
  roi: number; // Return on Investment % (صافي بعد خصم الاستثمار الأولي)
  npv: number; // Net Present Value (منظور المشروع - غير مرفوع بالتمويل)
  irr: number | null; // Internal Rate of Return % (متحقق من تقاربه)
  mirr: number | null; // Modified Internal Rate of Return %
  profitabilityIndex: number;
  breakEvenRevenue: number;
  breakEvenUnits: number | null;
  averageAnnualProfit: number;
  wacc: number; // Weighted Average Cost of Capital %
  isViable: boolean;
  // === منظور الملكية (Equity view): بعد خدمة الدين والضريبة ===
  equityCashFlows: number[]; // التدفق النقدي لصاحب المشروع بعد التمويل والضريبة
  equityNpv: number; // NPV من منظور الملكية
  equityIrr: number | null; // IRR من منظور الملكية %
  totalDebtService: number; // إجمالي خدمة الدين (أصل + فائدة)
  totalInterestPaid: number; // إجمالي الفوائد المدفوعة
  totalTaxPaid: number; // إجمالي ضريبة الدخل المدفوعة
  // === تحذيرات المحركات ===
  irrConverged: boolean; // هل تقارب حساب IRR للمشروع
  irrMethod: 'newton' | 'bisection' | 'none'; // الطريقة التي أنتجت الجذر
  multipleIRRsWarning: boolean; // تغيرات إشارة متعددة في التدفقات
  warnings: IRRWarningCode[]; // أكواد التحذير للعرض في الواجهة
}

// تحويل آمن لقيمة رقمية: NaN/null/undefined/'' → fallback، والصفر يبقى صفراً
// (يُصلح استبدال معدل الخصم 0% بصمت بـ 10%)
// ملاحظة: null و '' يتحولان بـ Number() إلى 0، لذا يُعالجان صراحةً قبل التحويل —
// وإلا فإن حقل معدل خصم فارغًا سيفسَّر كـ 0% خصم بدل القيمة الافتراضية
export function numOr(value: unknown, fallback: number): number {
  if (value === null || value === '') return fallback;
  if (typeof value === 'string' && value.trim() === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

// حساب صافي التدفق النقدي للسنة
export function calcNetCashFlow(year: YearRow): number {
  return (Number(year.revenues) || 0) - (Number(year.costs) || 0);
}

// NPV - صافي القيمة الحالية
export function calculateNPV(cashFlows: number[], discountRate: number): number {
  if (!cashFlows.length) return 0;
  const r = (discountRate || 0) / 100;
  return cashFlows.reduce((npv, cf, i) => npv + cf / Math.pow(1 + r, i), 0);
}

// عدد تغيرات الإشارة في تسلسل التدفقات (يتجاهل الأصفار)
// > 1 يعني احتمال وجود أكثر من جذر IRR (نظرية Norstrom)
export function countSignChanges(cashFlows: number[]): number {
  const signs = cashFlows.filter((v) => v !== 0).map((v) => Math.sign(v));
  let count = 0;
  for (let i = 1; i < signs.length; i++) {
    if (signs[i] !== signs[i - 1]) count++;
  }
  return count;
}

export interface IRRResult {
  rate: number | null; // % — جذر متحقق من صحته، null إذا لم يوجد جذر
  converged: boolean;
  method: 'newton' | 'bisection' | 'none';
  signChanges: number;
  multipleRootsWarning: boolean;
}

// IRR - معدل العائد الداخلي (نسخة موسعة مع تحقق التقارب)
// 1) Newton-Raphson ثم التحقق من |NPV(rate)| ≈ 0
// 2) عند الفشل: مسح شبكي للعثور على مجال إشارة ثم Bisection
// 3) إذا لم يوجد جذر في المجال [-99.99% , 1000%] → null (وليس قيمة عشوائية)
export function calculateIRRDetailed(cashFlows: number[]): IRRResult {
  const noRoot: IRRResult = { rate: null, converged: false, method: 'none', signChanges: 0, multipleRootsWarning: false };
  if (cashFlows.length < 2) return noRoot;
  const signChanges = countSignChanges(cashFlows);
  const flags = { signChanges, multipleRootsWarning: signChanges > 1 };

  const hasPositive = cashFlows.some((v) => v > 0);
  const hasNegative = cashFlows.some((v) => v < 0);
  if (!hasPositive || !hasNegative) return { ...noRoot, ...flags };

  // سماحية التحقق نسبية لحجم التدفقات
  const scale = Math.max(1, ...cashFlows.map((v) => Math.abs(v)));
  const npvTol = 1e-6 * scale;

  const npvAt = (rate: number): number => {
    let npv = 0;
    for (let t = 0; t < cashFlows.length; t++) {
      npv += cashFlows[t] / Math.pow(1 + rate, t);
    }
    return npv;
  };

  // --- المرحلة 1: Newton-Raphson من 10% ---
  let rate = 0.1;
  for (let i = 0; i < 100; i++) {
    let npv = 0;
    let dnpv = 0;
    for (let t = 0; t < cashFlows.length; t++) {
      const factor = Math.pow(1 + rate, t);
      npv += cashFlows[t] / factor;
      if (t > 0) {
        dnpv += (-t * cashFlows[t]) / Math.pow(1 + rate, t + 1);
      }
    }
    if (Math.abs(dnpv) < 1e-12) break;
    const newRate = rate - npv / dnpv;
    // حماية من التباعد: خروج عن المجال أو قيمة غير منتهية → انتقل للتحوير
    if (!Number.isFinite(newRate) || newRate <= -0.9999 || newRate > 1e4) break;
    rate = newRate;
    if (Math.abs(npvAt(rate)) <= npvTol) break;
  }
  // التحقق النهائي: القيمة المرشحة يجب أن تحقق NPV(IRR) ≈ 0 فعلاً
  if (rate > -0.9999 && rate <= 1e4 && Math.abs(npvAt(rate)) <= npvTol) {
    return { rate: rate * 100, converged: true, method: 'newton', ...flags };
  }

  // --- المرحلة 2: تحوير المجال [-99.99% , 1000%] ثم Bisection ---
  const LO = -0.9999;
  const HI = 10;
  const GRID = 2000;
  let prevRate = LO;
  let prevNpv = npvAt(LO);
  for (let i = 1; i <= GRID; i++) {
    const r = LO + (HI - LO) * (i / GRID);
    const npv = npvAt(r);
    if (prevNpv === 0) {
      return { rate: prevRate * 100, converged: true, method: 'bisection', ...flags };
    }
    if (prevNpv * npv < 0) {
      // وجدنا مجالاً فيه جذر → Bisection
      let lo = prevRate;
      let hi = r;
      let flo = prevNpv;
      let root = (lo + hi) / 2;
      for (let j = 0; j < 200; j++) {
        root = (lo + hi) / 2;
        const fm = npvAt(root);
        if (Math.abs(fm) <= npvTol) break;
        if (flo * fm < 0) {
          hi = root;
        } else {
          lo = root;
          flo = fm;
        }
      }
      const rootNpv = npvAt(root);
      if (Math.abs(rootNpv) <= npvTol) {
        return { rate: root * 100, converged: true, method: 'bisection', ...flags };
      }
    }
    prevRate = r;
    prevNpv = npv;
  }

  // لا جذر متحقق في المجال → null (قد تكون التدفقات ذات جذور متعددة لا تحقق NPV=0)
  return { rate: null, converged: false, method: 'none', ...flags };
}

// IRR - معدل العائد الداخلي (واجهة مختصرة: returns null if no verified root)
export function calculateIRR(cashFlows: number[]): number | null {
  return calculateIRRDetailed(cashFlows).rate;
}

// فترة الاسترداد
export function calculatePayback(cashFlows: number[]): number | null {
  if (!cashFlows.length) return null;
  let cumulative = 0;
  for (let i = 0; i < cashFlows.length; i++) {
    const prev = cumulative;
    cumulative += cashFlows[i];
    if (prev < 0 && cumulative >= 0) {
      // استرداد خلال هذه السنة
      const fraction = -prev / cashFlows[i];
      return i - 1 + fraction;
    }
  }
  return null;
}

// ROI - العائد على الاستثمار
// ROI = (إجمالي صافي الربح − الاستثمار الأولي) / الاستثمار الأولي × 100
// أي: صافي الربح يُقاس بعد استرداد رأس المال المستثمر [Reviewer 3, point 1]
export function calculateROI(totalProfit: number, investment: number): number {
  if (!investment) return 0;
  return ((totalProfit - investment) / investment) * 100;
}

// PI - مؤشر الربحية
export function calculatePI(cashFlows: number[], discountRate: number): number {
  const initial = Math.abs(cashFlows[0] || 0);
  if (!initial) return 0;
  const pvFuture = cashFlows.slice(1).reduce((sum, cf, i) => sum + cf / Math.pow(1 + discountRate / 100, i + 1), 0);
  return pvFuture / initial;
}

// MIRR - معدل العائد الداخلي المعدّل
export function calculateMIRR(cashFlows: number[], financeRate: number, reinvestRate: number): number | null {
  if (cashFlows.length < 2) return null;
  const positives = cashFlows.filter((v) => v > 0);
  const negatives = cashFlows.filter((v) => v < 0);
  if (!positives.length || !negatives.length) return null;

  // القيمة المستقبلية للتدفقات الموجبة (بمعدل إعادة الاستثمار)
  // ملاحظة: نستخدم فهرس كل تدفق مباشرة (وليس indexOf) لتفادي الالتباس عند تكرار نفس القيمة
  const fv = cashFlows.reduce((sum, cf, t) => {
    if (cf <= 0) return sum;
    const years = cashFlows.length - 1 - t;
    return sum + cf * Math.pow(1 + reinvestRate / 100, years);
  }, 0);

  // القيمة الحالية للتدفقات السالبة (بمعدل التمويل)
  const pv = cashFlows.reduce((sum, cf, t) => {
    if (cf >= 0) return sum;
    return sum + cf / Math.pow(1 + financeRate / 100, t);
  }, 0);

  if (pv === 0) return null;
  const n = cashFlows.length - 1;
  return (Math.pow(fv / Math.abs(pv), 1 / n) - 1) * 100;
}

// فترة الاسترداد المخصومة
export function calculateDiscountedPayback(cashFlows: number[], discountRate: number): number | null {
  if (!cashFlows.length) return null;
  const r = discountRate / 100;
  let cumulative = 0;
  for (let i = 0; i < cashFlows.length; i++) {
    const dcf = cashFlows[i] / Math.pow(1 + r, i);
    const prev = cumulative;
    cumulative += dcf;
    if (prev < 0 && cumulative >= 0) {
      const fraction = -prev / dcf;
      return i - 1 + fraction;
    }
  }
  return null;
}

// WACC - متوسط تكلفة رأس المال المرجّح
export function calculateWACC(
  equity: number,
  debt: number,
  costOfEquity: number,
  costOfDebt: number,
  taxRate: number = 0
): number {
  const total = equity + debt;
  if (total === 0) return 0;
  const equityWeight = equity / total;
  const debtWeight = debt / total;
  return (equityWeight * costOfEquity) + (debtWeight * costOfDebt * (1 - taxRate));
}

export function calculateIndicators(inputs: Partial<FinancialInputs>): CalculatedIndicators {
  const initialInvestment = Number(inputs.initialInvestment) || 0;
  const yearsData = inputs.yearsData || [];
  // الإصلاح: معدل الخصم 0% يُحترم كما أدخله المستخدم (كان يُستبدل بصمت بـ 10%)
  const discountRate = numOr(inputs.discountRate, 10);
  const fixedAssets = Number(inputs.fixedAssets) || 0;
  const operatingCosts = Number(inputs.operatingCosts) || 0;
  const loans = numOr(inputs.loans, 0);
  const interestRate = numOr(inputs.interestRate, 0);
  const taxRate = numOr(inputs.taxRate, 0);

  // صافي التدفق النقدي لكل سنة
  const yearlyNetCash = yearsData.map((y) => calcNetCashFlow(y));

  // السنة 0 = الاستثمار الأولي (سالب)
  const netCashFlows = [-initialInvestment, ...yearlyNetCash];

  // التراكمي
  const cumulativeCashFlows: number[] = [];
  let cum = 0;
  for (const cf of netCashFlows) {
    cum += cf;
    cumulativeCashFlows.push(cum);
  }

  const totalRevenues = yearsData.reduce((s, y) => s + (Number(y.revenues) || 0), 0);
  const totalCosts = yearsData.reduce((s, y) => s + (Number(y.costs) || 0), 0);
  const totalNetProfit = totalRevenues - totalCosts;

  const npv = calculateNPV(netCashFlows, discountRate);
  const irrResult = calculateIRRDetailed(netCashFlows);
  const irr = irrResult.rate;
  const mirr = calculateMIRR(netCashFlows, numOr(inputs.interestRate, discountRate), discountRate);
  const payback = calculatePayback(netCashFlows);
  const discountedPayback = calculateDiscountedPayback(netCashFlows, discountRate);
  const roi = calculateROI(totalNetProfit, initialInvestment);
  const pi = calculatePI(netCashFlows, discountRate);

  // WACC: رأس المال = الاستثمار - القروض، القروض = loans
  const equity = Math.max(0, initialInvestment - loans);
  const costOfEquity = discountRate; // تقديري = معدل الخصم
  // الإصلاح: تكلفة الدين 0% المُدخلة صراحةً لا تُستبدل بـ 5%
  const explicitInterest = inputs.interestRate !== undefined && inputs.interestRate !== null && Number.isFinite(Number(inputs.interestRate));
  const costOfDebt = explicitInterest ? interestRate : 5;
  const wacc = calculateWACC(equity, loans, costOfEquity, costOfDebt);

  // نقطة التعادل: التكاليف الثابتة / (1 - تكاليف متغيرة/إيرادات)
  const breakEvenRevenue = operatingCosts > 0 && totalRevenues > 0
    ? operatingCosts / (1 - (totalCosts - operatingCosts) / totalRevenues)
    : 0;

  const averageAnnualProfit = yearsData.length ? totalNetProfit / yearsData.length : 0;

  // ============================================================
  // منظور الملكية (Equity view): القرض والضريبة يدخلان التدفقات
  //   السنة 0: -(الاستثمار − مبلغ القرض المنصرف)
  //   السنة t: إيراد − تكلفة − خدمة الدين (أصل+فائدة) − ضريبة الدخل
  //   (الضريبة تُحسب على الربح الخاضع بعد خصم الفائدة)
  // عندما loans=0 و taxRate=0 → مطابق تماماً لمنظور المشروع
  // ============================================================
  const equityCashFlows: number[] = [];
  let totalDebtService = 0;
  let totalInterestPaid = 0;
  let totalTaxPaid = 0;

  let loanPeriod = numOr(inputs.loanPeriod, 0);
  if (loans > 0 && loanPeriod <= 0) loanPeriod = Math.max(yearsData.length, 1);

  if (loans > 0) {
    // جدول الإهلاك السنوي (دفعة ثابتة، 12 دفعة/سنة) — نفس محرك بطاقة القرض
    const amort = calculateAmortization(loans, interestRate, loanPeriod, 12);
    const yearlyDebt = new Map<number, { payment: number; interest: number }>();
    for (const row of amort.yearlySummary) {
      yearlyDebt.set(row.year, { payment: row.payment, interest: row.interest });
    }
    equityCashFlows.push(-(initialInvestment - loans));
    for (let t = 1; t <= yearsData.length; t++) {
      const rev = Number(yearsData[t - 1]?.revenues) || 0;
      const cost = Number(yearsData[t - 1]?.costs) || 0;
      const debt = yearlyDebt.get(t);
      const interest = debt ? debt.interest : 0;
      const service = debt ? debt.payment : 0;
      const taxable = Math.max(0, rev - cost - interest);
      const tax = (taxRate / 100) * taxable;
      totalDebtService += service;
      totalInterestPaid += interest;
      totalTaxPaid += tax;
      equityCashFlows.push(rev - cost - service - tax);
    }
  } else {
    equityCashFlows.push(-initialInvestment);
    for (let t = 1; t <= yearsData.length; t++) {
      const rev = Number(yearsData[t - 1]?.revenues) || 0;
      const cost = Number(yearsData[t - 1]?.costs) || 0;
      const tax = (taxRate / 100) * Math.max(0, rev - cost);
      totalTaxPaid += tax;
      equityCashFlows.push(rev - cost - tax);
    }
  }

  const equityNpv = calculateNPV(equityCashFlows, discountRate);
  const equityIrrResult = calculateIRRDetailed(equityCashFlows);
  const equityIrr = equityIrrResult.rate;

  // المجدد إذا NPV > 0 و IRR > معدل الخصم
  const isViable = npv > 0 && (irr === null || irr > discountRate);

  // تحذيرات المحرك
  const warnings: IRRWarningCode[] = [];
  if (irrResult.multipleRootsWarning) warnings.push('MULTIPLE_IRR');
  if (!irrResult.converged && irr === null) warnings.push('IRR_NOT_CONVERGED');
  if (!equityIrrResult.converged && equityIrr === null) warnings.push('EQUITY_IRR_NOT_CONVERGED');

  return {
    netCashFlows,
    cumulativeCashFlows,
    totalRevenues,
    totalCosts,
    totalNetProfit,
    paybackPeriod: payback,
    discountedPaybackPeriod: discountedPayback,
    roi,
    npv,
    irr,
    mirr,
    profitabilityIndex: pi,
    breakEvenRevenue,
    breakEvenUnits: null,
    averageAnnualProfit,
    wacc,
    isViable,
    equityCashFlows,
    equityNpv,
    equityIrr,
    totalDebtService,
    totalInterestPaid,
    totalTaxPaid,
    irrConverged: irrResult.converged,
    irrMethod: irrResult.method,
    multipleIRRsWarning: irrResult.multipleRootsWarning,
    warnings,
  };
}
