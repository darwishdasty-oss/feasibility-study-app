#!/usr/bin/env python3
"""
recompute_indicators.py — independent verification of the Feasibility-Study-App
financial engines (pure Python, standard library only).

Purpose (SoftwareX SOFTX-D-26-01641R1, Reviewer 2 point 7 & Reviewer 1 point 3):
    Provide an INDEPENDENT recomputation of NPV / IRR / MIRR / payback / ROI for
    a set of reference cases, so the TypeScript engines in src/lib/ can be
    cross-checked against a separately written implementation.

Independence statement:
    * The TypeScript engines locate IRR with Newton-Raphson (verified against
      NPV(IRR)=0) with a bisection fallback.
    * This script uses bisection ONLY, with a dense bracketing scan, so the two
      implementations converge by different numerical routes.
    * If the optional package numpy_financial is installed, results are
      additionally compared against it (third implementation).

Usage:
    python3 verification/recompute_indicators.py                # regenerate
                                                               # reference_outputs.json
                                                               # + run self-test
    python3 verification/recompute_indicators.py --self-test    # published-value
                                                               # assertions only

The generated file is consumed by tests/financial-engines.test.ts
(describe 'cross-verification vs independent Python reference'), so
`bun test` fails loudly if the JS engines ever drift from this reference.
"""

import argparse
import json
import math
import os
import sys
from datetime import datetime, timezone

# ---------------------------------------------------------------- engine ----


def npv(cash_flows, rate):
    """Net Present Value. `rate` as a fraction (0.10 = 10%)."""
    return sum(cf / (1.0 + rate) ** t for t, cf in enumerate(cash_flows))


def irr_bisection(cash_flows, lo=-0.9999, hi=10.0, grid=20000, max_iter=300):
    """IRR by dense bracketing + bisection (independent of the TS route).

    Returns the smallest verified root in [lo, hi] as a fraction, or None.
    Convergence is verified with |NPV(root)| <= 1e-10 * scale.
    """
    scale = max(1.0, max(abs(cf) for cf in cash_flows))
    tol = 1e-10 * scale

    def f(rate):
        return npv(cash_flows, rate)

    prev_r, prev_v = lo, f(lo)
    for i in range(1, grid + 1):
        r = lo + (hi - lo) * i / grid
        v = f(r)
        if prev_v == 0.0:
            return prev_r
        if prev_v * v < 0:
            a, b, fa = prev_r, r, prev_v
            for _ in range(max_iter):
                mid = (a + b) / 2.0
                fm = f(mid)
                if abs(fm) <= tol:
                    return mid
                if fa * fm < 0:
                    b = mid
                else:
                    a, fa = mid, fm
            mid = (a + b) / 2.0
            if abs(f(mid)) <= tol:
                return mid
        prev_r, prev_v = r, v
    return None


def payback(cash_flows):
    """Simple payback in years, or None if never recovered."""
    cumulative = 0.0
    for i, cf in enumerate(cash_flows):
        prev = cumulative
        cumulative += cf
        if prev < 0 and cumulative >= 0:
            return i - 1 + (-prev / cf)
    return None


def mirr(cash_flows, finance_rate, reinvest_rate):
    """Modified IRR. Rates as fractions."""
    n = len(cash_flows) - 1
    fv = sum(
        cf * (1.0 + reinvest_rate) ** (n - t)
        for t, cf in enumerate(cash_flows)
        if cf > 0
    )
    pv = sum(
        cf / (1.0 + finance_rate) ** t
        for t, cf in enumerate(cash_flows)
        if cf < 0
    )
    if pv == 0 or n < 1:
        return None
    return (fv / abs(pv)) ** (1.0 / n) - 1.0


def roi(total_profit, investment):
    """ROI net of the initial investment, in percent."""
    if investment == 0:
        return 0.0
    return (total_profit - investment) / investment * 100.0


# ------------------------------------------------------------ reference cases

# Each case: name, cash flows, rates, optional ROI inputs.
CASES = [
    {
        "name": "textbook_npv_10pct",
        "cashFlows": [-100, 60, 60],
        "discountRate": 0.10,
        "financeRate": 0.10,
        "reinvestRate": 0.10,
        "roiProfit": None,
        "roiInvestment": None,
        "publishedRef": "NPV(10%) = 4.132231 (analytic)",
    },
    {
        "name": "textbook_irr_exact_10pct",
        "cashFlows": [-100, 110],
        "discountRate": 0.10,
        "financeRate": 0.0,
        "reinvestRate": 0.0,
        "roiProfit": None,
        "roiInvestment": None,
        "publishedRef": "IRR = 10% exactly (analytic)",
    },
    {
        "name": "excel_irr_doc_5flows",
        "cashFlows": [-70000, 12000, 15000, 18000, 21000],
        "discountRate": 0.10,
        "financeRate": 0.10,
        "reinvestRate": 0.12,
        "roiProfit": None,
        "roiInvestment": None,
        "publishedRef": "IRR = -2.1245% (Microsoft Excel IRR documentation example)",
    },
    {
        "name": "excel_numpyfin_irr_doc",
        "cashFlows": [-70000, 12000, 15000, 18000, 21000, 26000],
        "discountRate": 0.10,
        "financeRate": 0.10,
        "reinvestRate": 0.12,
        "roiProfit": None,
        "roiInvestment": None,
        "publishedRef": "IRR = 8.6631% (Microsoft Excel IRR documentation, 6-period extension)",
    },
    {
        "name": "reviewer_pathological_no_root",
        "cashFlows": [-1000, 6, -37.3],
        "discountRate": 0.10,
        "financeRate": 0.10,
        "reinvestRate": 0.10,
        "roiProfit": None,
        "roiInvestment": None,
        "publishedRef": "NPV < 0 everywhere -> no real IRR (SOFTX review R2#5)",
    },
    {
        "name": "negative_npv_project",
        "cashFlows": [-1000, 100, 100, 100, 100, 100],
        "discountRate": 0.10,
        "financeRate": 0.10,
        "reinvestRate": 0.10,
        "roiProfit": 500.0,
        "roiInvestment": 1000.0,
        "publishedRef": "loss-making project (SOFTX review R3#5)",
    },
    {
        "name": "multiple_irr_roots",
        "cashFlows": [-100, 230, -132],
        "discountRate": 0.10,
        "financeRate": 0.10,
        "reinvestRate": 0.10,
        "roiProfit": None,
        "roiInvestment": None,
        "publishedRef": "roots at 10% and 20% (Norstrom: 2 sign changes)",
    },
    {
        "name": "zero_discount_rate",
        "cashFlows": [-1000, 500, 500, 500],
        "discountRate": 0.0,
        "financeRate": 0.10,
        "reinvestRate": 0.10,
        "roiProfit": None,
        "roiInvestment": None,
        "publishedRef": "NPV(0%) = simple sum = 1500 (SOFTX review R2#4)",
    },
    {
        "name": "project_fixture_viable",
        "cashFlows": [-1000, 500, 500, 500],
        "discountRate": 0.10,
        "financeRate": 0.10,
        "reinvestRate": 0.10,
        "roiProfit": 1500.0,
        "roiInvestment": 1000.0,
        "publishedRef": "standard viable fixture of the test suite",
    },
    {
        "name": "mirr_zero_rates",
        "cashFlows": [-100, 50, 50],
        "discountRate": 0.10,
        "financeRate": 0.10,
        "reinvestRate": 0.10,
        "roiProfit": None,
        "roiInvestment": None,
        "publishedRef": "MIRR = 2.4695% (hand-verified: fv=105, pv=-100, n=2)",
    },
]


def compute_case(case):
    flows = case["cashFlows"]
    r = case["discountRate"]
    irr = irr_bisection(flows)
    mirr_v = mirr(flows, case["financeRate"], case["reinvestRate"])
    return {
        "npv": npv(flows, r),
        "irr": None if irr is None else irr * 100.0,      # percent, like the app
        "payback": payback(flows),
        "mirr": None if mirr_v is None else mirr_v * 100.0,  # percent
        "roi": None
        if case["roiProfit"] is None or case["roiInvestment"] is None
        else roi(case["roiProfit"], case["roiInvestment"]),
    }


# ------------------------------------------------------------- self test ----


def self_test():
    """Assert the engine against hand-verifiable / published values."""
    failures = []

    def check(label, got, want, tol):
        ok = got is not None and abs(got - want) <= tol
        print(f"  [{'OK' if ok else 'FAIL'}] {label}: got {got!r}, want {want!r} (tol {tol})")
        if not ok:
            failures.append(label)

    print("Self-test against published / analytic values:")
    rows = {c["name"]: compute_case(c) for c in CASES}

    check("NPV textbook (analytic 4.1322314)", rows["textbook_npv_10pct"]["npv"],
          4.132231404958677, 1e-9)
    check("IRR [-100,110] = 10%", rows["textbook_irr_exact_10pct"]["irr"], 10.0, 1e-6)
    check("IRR Excel doc 5 flows = -2.1245%",
          rows["excel_irr_doc_5flows"]["irr"], -2.1245, 1e-3)
    check("IRR Excel doc 6 flows = 8.6631%",
          rows["excel_numpyfin_irr_doc"]["irr"], 8.6631, 1e-3)
    check("pathological flows -> no IRR",
          0.0 if rows["reviewer_pathological_no_root"]["irr"] is None else 1.0,
          0.0, 0)
    check("zero rate -> NPV = 500 (reviewer R2#4)",
          rows["zero_discount_rate"]["npv"], 500.0, 1e-9)
    check("multiple roots -> first verified root 10%",
          rows["multiple_irr_roots"]["irr"], 10.0, 1e-6)
    check("MIRR [-100,50,50] @10/10 = 2.4695%", rows["mirr_zero_rates"]["mirr"],
          2.469507, 1e-4)
    check("MIRR [-100,110] @0/0 = 10%",
          rows["textbook_irr_exact_10pct"]["mirr"], 10.0, 1e-6)
    check("negative project IRR = -19.4019%",
          rows["negative_npv_project"]["irr"], -19.4019, 1e-3)
    check("ROI net (1500-1000)/1000 = 50%", rows["project_fixture_viable"]["roi"], 50.0, 1e-9)
    check("ROI net (500-1000)/1000 = -50%", rows["negative_npv_project"]["roi"], -50.0, 1e-9)

    # Optional third implementation
    try:
        import numpy_financial as npf  # type: ignore

        print("\nCross-check against numpy_financial (third implementation):")
        scale_tol_cases = {c["name"]: max(1.0, max(abs(x) for x in c["cashFlows"])) for c in CASES}
        for c in CASES:
            got = rows[c["name"]]
            ref_irr = npf.irr(c["cashFlows"])
            # numpy_financial returns nan (not None) when no root exists
            if isinstance(ref_irr, float) and math.isnan(ref_irr):
                ref_irr = None
            our_irr = None if got["irr"] is None else got["irr"] / 100.0
            scale = scale_tol_cases[c["name"]]
            if ref_irr is None:
                ok = our_irr is None
            elif our_irr is None:
                ok = abs(npv(c["cashFlows"], ref_irr)) > 1e-7 * scale  # our None justified
            else:
                ok = abs(ref_irr - our_irr) < 1e-4 or abs(
                    npv(c["cashFlows"], our_irr)
                ) <= 1e-7 * scale
            print(f"  [{'OK' if ok else 'FAIL'}] {c['name']}: numpy_financial irr="
                  f"{ref_irr}, ours={our_irr}")
            if not ok:
                failures.append(f"numpy:{c['name']}")
    except ImportError:
        print("\n(numpy_financial not installed — skipped third-implementation"
              " cross-check; install with: pip install numpy-financial)")

    return failures


# ------------------------------------------------------------------ main ----


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true",
                        help="only run the published-value assertions")
    args = parser.parse_args()

    if args.self_test:
        failures = self_test()
        sys.exit(1 if failures else 0)

    results = []
    print(f"{'case':34s} {'NPV':>14s} {'IRR %':>10s} {'payback':>9s} "
          f"{'MIRR %':>10s} {'ROI %':>9s}")
    for c in CASES:
        got = compute_case(c)
        results.append({
            "name": c["name"],
            "cashFlows": c["cashFlows"],
            "discountRate": c["discountRate"] * 100.0,   # percent, like the app
            "financeRate": c["financeRate"] * 100.0,
            "reinvestRate": c["reinvestRate"] * 100.0,
            "roiProfit": c["roiProfit"],
            "roiInvestment": c["roiInvestment"],
            "publishedRef": c["publishedRef"],
            "expected": got,
        })
        def fmt(x, nd=4):
            return "-" if x is None else f"{x:.{nd}f}"
        print(f"{c['name']:34s} {fmt(got['npv']):>14s} {fmt(got['irr']):>10s} "
              f"{fmt(got['payback']):>9s} {fmt(got['mirr']):>10s} "
              f"{fmt(got['roi']):>9s}")

    out = {
        "meta": {
            "generator": "verification/recompute_indicators.py",
            "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "method": "independent pure-Python bisection IRR (Newton-free), "
                      "verified against published values via --self-test",
            "consumedBy": "tests/financial-engines.test.ts "
                          "(cross-verification describe block)",
            "irrUnits": "percent",
            "toleranceNote": "TS tests compare with toBeCloseTo(..., 3-4 decimals)",
        },
        "cases": results,
    }
    out_path = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                            "reference_outputs.json")
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(out, fh, indent=2, ensure_ascii=False)
    print(f"\nWrote {len(results)} reference cases -> {out_path}")

    print()
    failures = self_test()
    if failures:
        print(f"\nSELF-TEST FAILURES: {failures}")
        sys.exit(1)
    print("\nAll self-test assertions passed.")


if __name__ == "__main__":
    main()
