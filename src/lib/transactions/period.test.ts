import { describe, expect, it } from "vitest";
import {
  calculateCategoryTotals,
  chartCategoryTotals,
  getPeriodBounds,
  groupTransactionsByDay,
  readPeriodFromSearch,
  shiftMonth,
  calculateOpeningAndClosingBalance,
} from "@/lib/transactions/period";

describe("transaction period helpers", () => {
  it("navigates months across year boundaries and restores URL period state", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2025-12", 1)).toBe("2026-01");
    expect(readPeriodFromSearch("?month=2026-10&period=week&date=2026-10-14")).toMatchObject({
      month: "2026-10",
      period: "week",
      day: "2026-10-14",
    });
  });

  it("calculates day and week boundaries consistently", () => {
    expect(getPeriodBounds({
      period: "day",
      day: "2026-11-07",
      customStart: "",
      customEnd: "",
    })).toEqual({ start: "2026-11-07", end: "2026-11-07" });
    expect(getPeriodBounds({
      period: "week",
      day: "2026-11-07",
      customStart: "",
      customEnd: "",
    })).toEqual({ start: "2026-11-02", end: "2026-11-08" });
  });
});

describe("transaction summaries", () => {
  const rows = [
    { id: "1", type: "INCOME" as const, category: "Labour", amount: 900, expense_date: "2026-11-06T08:00:00.000Z", description: "Service" },
    { id: "2", type: "EXPENSE" as const, category: "Parts", amount: 300, expense_date: "2026-11-06T09:00:00.000Z", description: "Parts" },
    { id: "3", type: "INCOME" as const, category: "Parts sale", amount: 100, expense_date: "2026-11-05T07:00:00.000Z", description: "Sale" },
  ];

  it("groups transactions by day and calculates income and expense totals", () => {
    const groups = groupTransactionsByDay(rows);
    expect(groups.map((group) => group.date)).toEqual(["2026-11-06", "2026-11-05"]);
    expect(groups[0]).toMatchObject({ income: 900, expense: 300, rows: [{ id: "2" }, { id: "1" }] });
  });

  it("keeps every category in ranked data and folds sub-one-percent slices into Other", () => {
    const categories = calculateCategoryTotals([
      { ...rows[0], amount: 990 },
      { ...rows[2], amount: 9 },
      { ...rows[2], id: "4", category: "Small", amount: 1 },
    ], "INCOME");
    expect(categories).toHaveLength(3);
    const chart = chartCategoryTotals(categories);
    expect(chart.some((item) => item.category === "Other")).toBe(true);
    expect(chart.reduce((total, item) => total + item.percentage, 0)).toBeCloseTo(100, 8);
  });

  it("calculates opening and closing balances from transactions outside the visible period", () => {
    const allRows = [
      ...rows,
      { id: "4", type: "EXPENSE" as const, category: "Food", amount: 50, expense_date: "2026-10-30T08:00:00.000Z", description: "Earlier" },
      { id: "5", type: "INCOME" as const, category: "Other income", amount: 200, expense_date: "2026-12-01T08:00:00.000Z", description: "Later" },
    ];
    expect(calculateOpeningAndClosingBalance(allRows, "2026-11-01", "2026-11-30")).toEqual({
      opening: -50,
      income: 1000,
      expense: 300,
      closing: 650,
    });
  });
});
