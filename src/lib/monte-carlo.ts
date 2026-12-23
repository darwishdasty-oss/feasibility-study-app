// محاكاة مونت كارلو - تحليل المخاطر الكمي
// يولّد آلاف السيناريوهات العشوائية لحساب توزيع الاحتمالات
//
// v1.1.0 revisions (SoftwareX SOFTX-D-26-01641R1 review round):
//  1. Optional deterministic seed (reproducible results)             [Reviewer 2, point 12]
//  2. Histogram's last bin is inclusive → the maximum NPV is counted [Reviewer 2, point 12]
//  3. IRR per iteration now uses the verified engine in
//     calculations.ts (convergence-checked, bisection fallback)      [Reviewer 2, point 5]

import { calculateIRR } from './calculations';

export interface MonteCarloInputs {
  initialInvestment: number;
  yearsData: Array<{ year: number; revenues: number; costs: number }>;
  discountRate: number;
  // معاملات التذبذب (Volatility) - نسبة الانحراف المعياري
  revenueVolatility: number; // مثال: 0.2 = ±20%
  costVolatility: number;
  iterations: number; // عدد التجارب
  /** بذرة عشوائية اختيارية — نفس البذرة تعطي نفس النتائج تماماً */
  seed?: number;
}

export interface MonteCarloResult {
  iterations: number;
  npvMean: number;
  npvMedian: number;
  npvStd: number;
  npvMin: number;
  npvMax: number;
  npvP5: number;   // Percentile 5%
  npvP25: number;
  npvP75: number;
  npvP95: number;
  probNPVPositive: number; // احتمال أن NPV > 0
  probIRRDiscount: number; // احتمال IRR > معدل الخصم
  expectedShortfall: number; // متوسط الخسارة في أسوأ 5%
  riskAdjustedNPV: number; // NPV مع تعديل المخاطر
  distribution: Array<{ bin: string; count: number; npv: number }>; // توزيع NPV
  samplePaths: number[][]; // عينة من مسارات NPV التراكمي
  var95: number; // Value at Risk 95%
  cvar95: number; // Conditional VaR
}

// مولّد أرقام شبه عشوائية حتمي (mulberry32) — يسمح بتكرار المحاكاة بنفس البذرة
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// مولّد أرقام عشوائية بتوزيع طبيعي (Box-Muller) فوق مولّد موحد مُمرَّر
function normalRandom(mean: number, std: number, rand: () => number): number {
  let u = 0, v = 0;
  while (u === 0) u = rand();
  while (v === 0) v = rand();
  const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  return mean + z * std;
}

export function runMonteCarlo(inputs: MonteCarloInputs): MonteCarloResult {
  const {
    initialInvestment,
    yearsData,
    discountRate,
    revenueVolatility,
    costVolatility,
    iterations,
  } = inputs;

  // بذرة حتمية اختيارية: نفس البذرة → نفس النتائج تماماً (قابلية التكرار)
  const seed = inputs.seed;
  const rand = seed !== undefined && seed !== null && Number.isFinite(Number(seed))
    ? mulberry32(Number(seed))
    : Math.random;

  const r = discountRate / 100;
  const npvs: number[] = [];
  const irrs: number[] = [];
  const samplePaths: number[][] = [];
  const samplePathCount = Math.min(50, iterations);

  for (let i = 0; i < iterations; i++) {
    const cashFlows: number[] = [-initialInvestment];
    const path: number[] = [-initialInvestment];
    let cumulative = -initialInvestment;

    for (const year of yearsData) {
      // توليد إيرادات وتكاليف عشوائية بتوزيع طبيعي
      const randomRev = normalRandom(year.revenues, year.revenues * revenueVolatility, rand);
      const randomCost = normalRandom(year.costs, year.costs * costVolatility, rand);

      const netCF = Math.max(0, randomRev) - Math.max(0, randomCost);
      cashFlows.push(netCF);
      cumulative += netCF;
      path.push(cumulative);
    }

    // حساب NPV
    const npv = cashFlows.reduce((sum, cf, t) => sum + cf / Math.pow(1 + r, t), 0);
    npvs.push(npv);

    // حفظ عينة من المسارات
    if (i < samplePathCount) samplePaths.push(path);

    // IRR عبر المحرك المتحقق من التقارب (calculations.ts)
    const irr = calculateIRR(cashFlows);
    if (irr !== null) irrs.push(irr);
  }

  // إحصائيات NPV
  npvs.sort((a, b) => a - b);
  const npvMean = npvs.reduce((s, v) => s + v, 0) / npvs.length;
  const npvMedian = npvs[Math.floor(npvs.length / 2)];
  const npvStd = Math.sqrt(npvs.reduce((s, v) => s + Math.pow(v - npvMean, 2), 0) / npvs.length);
  const npvMin = npvs[0];
  const npvMax = npvs[npvs.length - 1];

  const percentile = (p: number) => npvs[Math.floor(npvs.length * p)];
  const npvP5 = percentile(0.05);
  const npvP25 = percentile(0.25);
  const npvP75 = percentile(0.75);
  const npvP95 = percentile(0.95);

  const probNPVPositive = npvs.filter((v) => v > 0).length / npvs.length;
  const probIRRDiscount = irrs.filter((v) => v > discountRate).length / Math.max(irrs.length, 1);

  // أسوأ 5% - Expected Shortfall
  const worst5 = npvs.slice(0, Math.floor(npvs.length * 0.05));
  const expectedShortfall = worst5.reduce((s, v) => s + v, 0) / Math.max(worst5.length, 1);

  // NPV معدّل بالمخاطرة: NPV - (1.65 * std) — عند مستوى ثقة 95%
  const riskAdjustedNPV = npvMean - 1.65 * npvStd;

  // VaR 95%: القيمة التي لا يتجاوزها الخسارة إلا في 5% من الحالات
  const var95 = npvP5; // الخسارة عند_percentile 5
  // CVaR: متوسط الخسائر تحت الـ VaR
  const cvar95 = expectedShortfall;

  // توزيع NPV في bins — الحاوية الأخيرة شاملة (≤) حتى لا يضيع الحد الأقصى
  const binCount = 20;
  const range = npvMax - npvMin;
  const binSize = range / binCount;
  const distribution: Array<{ bin: string; count: number; npv: number }> = [];
  if (range === 0 || !Number.isFinite(binSize) || binSize === 0) {
    // توزيع منحل (تقلب = 0): حاوية واحدة تحتوي كل القيم
    distribution.push({ bin: formatShort(npvMin), count: npvs.length, npv: npvMin });
  } else {
    for (let b = 0; b < binCount; b++) {
      const binStart = npvMin + b * binSize;
      const binEnd = binStart + binSize;
      const isLast = b === binCount - 1;
      const count = npvs.filter((v) => v >= binStart && (isLast ? v <= npvMax : v < binEnd)).length;
      distribution.push({
        bin: `${formatShort(binStart)} - ${formatShort(binEnd)}`,
        count,
        npv: binStart + binSize / 2,
      });
    }
  }

  return {
    iterations,
    npvMean,
    npvMedian,
    npvStd,
    npvMin,
    npvMax,
    npvP5,
    npvP25,
    npvP75,
    npvP95,
    probNPVPositive,
    probIRRDiscount,
    expectedShortfall,
    riskAdjustedNPV,
    distribution,
    samplePaths,
    var95,
    cvar95,
  };
}

function formatShort(n: number): string {
  if (Math.abs(n) >= 1e9) return (n / 1e9).toFixed(1) + 'B';
  if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return n.toFixed(0);
}
