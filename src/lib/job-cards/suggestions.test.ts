import { describe, expect, it } from "vitest";
import { normalizeJobCardDocument } from "@/lib/job-cards/migration";
import {
  buildJobCardSuggestionIndex,
  normalizeSuggestionText,
  rankJobCardSuggestions,
  type SuggestionIndexSource,
} from "@/lib/job-cards/suggestions";

function source(overrides: Partial<SuggestionIndexSource> = {}): SuggestionIndexSource {
  return {
    id: "s",
    visit_id: "visit",
    vehicle_id: "car",
    field: "repair",
    value: "Oil change",
    normalized: "oilchange",
    prefixes: ["o", "oi", "oil", "oilc", "oilch", "oilcha", "oilchan", "oilchang", "oilchange"],
    bigrams: ["oi", "il", "lc", "ch", "ha", "an", "ng", "ge"],
    trigrams: ["oil", "ilc", "lch", "cha", "han", "ang", "nge"],
    customer_name: "Rajan",
    address: "Kundara",
    phone_office: "",
    phone_residence: "",
    customer_norm: "rajan",
    phone: "9847922771",
    phone_norm: "9847922771",
    model: "Swift",
    model_norm: "swift",
    registration: "KL-01-AB-1234",
    registration_norm: "KL01AB1234",
    date: "2026-11-12",
    ...overrides,
  };
}

describe("job card suggestions", () => {
  it("normalizes case, punctuation, and Malayalam Unicode", () => {
    expect(normalizeSuggestionText("Oil-change ")).toBe("oilchange");
    expect(normalizeSuggestionText("അമ്മ")).toBe(normalizeSuggestionText("അമ്മ".normalize("NFD")));
  });

  it("ranks same-vehicle above same-model and global matches; prefix beats fuzzy", () => {
    const sameVehicle = source({ id: "vehicle", vehicle_id: "car-1" });
    const sameModel = source({ id: "model", vehicle_id: "car-2" });
    const global = source({ id: "global", vehicle_id: "car-3", value: "Oil filter", normalized: "oilfilter" });
    const fuzzy = source({ id: "fuzzy", value: "Oli chang", normalized: "olichang", prefixes: ["o", "ol", "oli"] });
    const ranked = rankJobCardSuggestions("repair", "oil", [global, sameModel, sameVehicle, fuzzy], {
      vehicleId: "car-1",
      model: "Swift",
    });
    expect(ranked[0].value).toBe("Oil change");
    expect(ranked[0].source).toBe("This vehicle");
    expect(ranked.findIndex((item) => item.value === "Oil filter"))
      .toBeLessThan(ranked.findIndex((item) => item.value === "Oli chang"));
  });

  it("keeps an exact prefix above a fuzzy same-vehicle match", () => {
    const sameVehicleFuzzy = source({
      id: "fuzzy-vehicle",
      vehicle_id: "car",
      value: "Oli filter",
      normalized: "olifilter",
    });
    const globalPrefix = source({
      id: "prefix-global",
      vehicle_id: "another-car",
      value: "Oil filter",
      normalized: "oilfilter",
    });
    expect(rankJobCardSuggestions("repair", "oilfilt", [sameVehicleFuzzy, globalPrefix], {
      vehicleId: "car",
    })[0].value).toBe("Oil filter");
  });

  it("merges near-duplicate casing by frequency and ignores Draft and Cancelled visits", () => {
    const complete = (status: "Open" | "Delivered" | "Draft" | "Cancelled") => normalizeJobCardDocument("v", {
      status,
      job_number: "100",
      vehicle_number: "KL-01-AB-1234",
      vehicle_model: "Swift",
      customer_name: "Rajan",
      mobile_number: "9847922771",
      demanded_repairs: ["Oil change"],
      work_done_items: [],
    });
    const entries = [
      ...buildJobCardSuggestionIndex("1", "car", complete("Delivered")),
      ...buildJobCardSuggestionIndex("1b", "car", complete("Delivered")),
      ...buildJobCardSuggestionIndex("2", "car", { ...complete("Open"), demanded_repairs: ["oil change "] }),
      ...buildJobCardSuggestionIndex("3", "car", { ...complete("Draft"), demanded_repairs: ["Oil junk"] }),
      ...buildJobCardSuggestionIndex("4", "car", { ...complete("Cancelled"), demanded_repairs: ["Old repair"] }),
    ].filter((entry) => entry.field === "repair");
    const ranked = rankJobCardSuggestions("repair", "oil", entries);
    expect(ranked).toHaveLength(1);
    expect(ranked[0].value).toBe("Oil change");
    expect(entries.some((entry) => entry.value === "Oil junk" || entry.value === "Old repair")).toBe(false);
  });

  it("offers a vehicle's last amount or the overall median without applying it", () => {
    const rows = [
      source({ id: "one", field: "work_done", value: "Brake pad", normalized: "brakepad", amount: 100, vehicle_id: "other" }),
      source({ id: "two", field: "work_done", value: "Brake pad", normalized: "brakepad", amount: 200, vehicle_id: "other" }),
      source({ id: "three", field: "work_done", value: "Brake pad", normalized: "brakepad", amount: 500, vehicle_id: "car" }),
    ];
    const sameVehicle = rankJobCardSuggestions("work_done", "brake", rows, { vehicleId: "car" })[0];
    expect(sameVehicle.extra.vehicle_last_amount).toBe(500);
    expect(sameVehicle.extra.amount_source).toBe("This vehicle");

    const general = rankJobCardSuggestions("work_done", "brake", rows)[0];
    expect(general.extra.amount_suggestion).toBe(200);
    expect(general.extra.amount_source).toBe("Overall median");
  });
});
