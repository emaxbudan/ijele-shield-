import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  estimatePremiumStroops,
  formatStroops,
  parseXlmToStroops,
  stroopsToDecimalString,
} from "../regions.ts";

describe("estimatePremiumStroops", () => {
  it("returns 0 when coverage is 0 or negative", () => {
    assert.equal(estimatePremiumStroops("Drought", 15, BigInt(0), 604_800), BigInt(0));
    assert.equal(estimatePremiumStroops("Flood", 55, BigInt(-100), 604_800), BigInt(0));
  });

  it("matches on-chain Drought formula (base 800 bps + duration + risk)", () => {
    // 15 mm => thresholdScaled = 1500; risk = floor((1400 * 500) / 4900) = 142
    // 7 days => 1 week => duration = 50 bps; total = 992 bps
    const coverage = BigInt(10_000_000_000); // 1000 XLM
    const premium = estimatePremiumStroops("Drought", 15, coverage, 604_800);
    assert.equal(premium, (coverage * BigInt(992)) / BigInt(10_000));
  });

  it("matches on-chain Flood formula with zero risk surcharge above 150 mm", () => {
    // 150 mm => thresholdScaled = 15000 => risk = 0
    // 7 days => duration = 50 bps; total = 650 bps
    const coverage = BigInt(10_000);
    const premium = estimatePremiumStroops("Flood", 150, coverage, 604_800);
    assert.equal(premium, BigInt(650));
  });

  it("caps duration surcharge at 400 bps (8+ weeks)", () => {
    // 90 days = 12 weeks => capped at 400 bps
    // Heatwave at 45°C => risk = 0; base = 700; total = 1100 bps
    const coverage = BigInt(10_000);
    const premium = estimatePremiumStroops("Heatwave", 45, coverage, 7_776_000);
    assert.equal(premium, BigInt(1_100));
  });

  it("enforces minimum 1 stroop for tiny positive coverage", () => {
    const premium = estimatePremiumStroops("Flood", 150, BigInt(1), 120);
    assert.equal(premium, BigInt(1));
  });
});

describe("parseXlmToStroops", () => {
  it("parses integer and decimal XLM amounts into 7-decimal stroops", () => {
    assert.equal(parseXlmToStroops("1"), BigInt(10_000_000));
    assert.equal(parseXlmToStroops("250.5"), BigInt(2_505_000_000));
    assert.equal(parseXlmToStroops("0.0000001"), BigInt(1));
    assert.equal(parseXlmToStroops("  42.123456789 "), BigInt(421_234_567));
  });

  it("returns 0 for invalid or zero inputs", () => {
    assert.equal(parseXlmToStroops(""), BigInt(0));
    assert.equal(parseXlmToStroops("-5"), BigInt(0));
    assert.equal(parseXlmToStroops("abc"), BigInt(0));
    assert.equal(parseXlmToStroops("0"), BigInt(0));
  });
});

describe("formatStroops & stroopsToDecimalString", () => {
  it("formats stroops with grouping and fixed decimals", () => {
    assert.equal(formatStroops(BigInt(12_345_000_000)), "1,234.50");
    assert.equal(formatStroops(BigInt(-50_000_000), 2), "-5.00");
    assert.equal(formatStroops(BigInt(20_000_000), 0), "2");
  });

  it("converts stroops to trimmed decimal string", () => {
    assert.equal(stroopsToDecimalString(BigInt(10_000_000)), "1");
    assert.equal(stroopsToDecimalString(BigInt(12_500_000)), "1.25");
    assert.equal(stroopsToDecimalString(BigInt(1)), "0.0000001");
  });
});
