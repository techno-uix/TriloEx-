import { describe, expect, it } from "vitest";
import {
  EXPENSE_CATEGORY_GROUPS,
  EXPENSE_CATEGORIES,
  formatCategory,
  INCOME_TYPES,
} from "@/lib/transaction-config";

describe("transaction category configuration", () => {
  it("keeps expense and income category sets separate", () => {
    for (const category of ["Salary Advance", "Food", "Milk", "Car Washing", "Bike Washing", "Spare Parts", "Lathe Work", "Paint Purchase", "Spare Parts Purchase", "Recovery Van", "JK", "Donation"]) {
      expect(EXPENSE_CATEGORIES).toContain(category);
      expect(INCOME_TYPES as readonly string[]).not.toContain(category);
    }
  });

  it("renders known emojis and leaves unknown categories safely unmodified", () => {
    expect(formatCategory("Car Washing")).toBe("🚗 Car Washing");
    expect(formatCategory("Bike Washing")).toBe("🏍️ Bike Washing");
    expect(formatCategory("Future category")).toBe("Future category");
  });

  it("uses valid category groups for edited expense categories", () => {
    expect(EXPENSE_CATEGORY_GROUPS.Operations).toContain("Salary Advance");
    expect(EXPENSE_CATEGORY_GROUPS.Workshop).toContain("Car Washing");
  });
});
