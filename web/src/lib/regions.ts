export type TriggerTypeKey = "Drought" | "Flood" | "Heatwave";

export interface RegionPreset {
  code: string;
  name: string;
  country: string;
  lat: number;
  lon: number;
  climateNote: string;
  recommendedTrigger: TriggerTypeKey;
  defaultThreshold: number; // human units: mm for Drought/Flood, °C for Heatwave
}

export const REGION_PRESETS: RegionPreset[] = [
  {
    code: "LAGOS",
    name: "Lagos Coastal Belt",
    country: "Nigeria",
    lat: 6.5244,
    lon: 3.3792,
    climateNote: "High coastal rainfall & flash-flood risk during wet months",
    recommendedTrigger: "Flood",
    defaultThreshold: 55,
  },
  {
    code: "KANO",
    name: "Kano Savanna",
    country: "Nigeria",
    lat: 12.0022,
    lon: 8.592,
    climateNote: "Semi-arid millet & groundnut belt sensitive to dry spells",
    recommendedTrigger: "Drought",
    defaultThreshold: 12,
  },
  {
    code: "NAIROBI",
    name: "Nairobi Highlands",
    country: "Kenya",
    lat: -1.2921,
    lon: 36.8219,
    climateNote: "Tea & horticulture zone exposed to seasonal rain shifts",
    recommendedTrigger: "Drought",
    defaultThreshold: 15,
  },
  {
    code: "ACCRA",
    name: "Accra Plains",
    country: "Ghana",
    lat: 5.6037,
    lon: -0.187,
    climateNote: "Coastal logistics & peri-urban farming flood exposure",
    recommendedTrigger: "Flood",
    defaultThreshold: 50,
  },
  {
    code: "LUSAKA",
    name: "Lusaka Maize Belt",
    country: "Zambia",
    lat: -15.3875,
    lon: 28.3228,
    climateNote: "Rain-fed maize region vulnerable to dry-season heat",
    recommendedTrigger: "Heatwave",
    defaultThreshold: 36,
  },
  {
    code: "SAOPAULO",
    name: "São Paulo Agro",
    country: "Brazil",
    lat: -23.5505,
    lon: -46.6333,
    climateNote: "Coffee & sugarcane corridor with heavy storm events",
    recommendedTrigger: "Flood",
    defaultThreshold: 60,
  },
  {
    code: "DESMOINES",
    name: "Des Moines Corn Belt",
    country: "USA",
    lat: 41.5868,
    lon: -93.625,
    climateNote: "Midwest grain belt sensitive to peak-summer heatwaves",
    recommendedTrigger: "Heatwave",
    defaultThreshold: 35,
  },
];

export const DURATION_OPTIONS = [
  { label: "2 Minutes (Testnet Demo)", seconds: 120 },
  { label: "7 Days", seconds: 604_800 },
  { label: "14 Days", seconds: 1_209_600 },
  { label: "30 Days", seconds: 2_592_000 },
];

export const THRESHOLD_BOUNDS: Record<
  TriggerTypeKey,
  { min: number; max: number; unit: string }
> = {
  Drought: { min: 1, max: 50, unit: "mm" },
  Flood: { min: 20, max: 500, unit: "mm" },
  Heatwave: { min: 25, max: 55, unit: "°C" },
};

/**
 * Mirrors the on-chain Soroban risk-weighted `quote_premium` formula (in stroops).
 */
export function estimatePremiumStroops(
  trigger: TriggerTypeKey,
  thresholdHuman: number,
  coverageStroops: bigint,
  durationSecs: number
): bigint {
  if (coverageStroops <= BigInt(0)) return BigInt(0);
  const thresholdScaled = Math.round(thresholdHuman * 100);
  const baseBps =
    trigger === "Drought" ? BigInt(800) : trigger === "Flood" ? BigInt(600) : BigInt(700);
  const weeks = BigInt(Math.floor(durationSecs / 604_800));
  const durationBps = weeks * BigInt(50) > BigInt(400) ? BigInt(400) : weeks * BigInt(50);

  let riskNum = 0;
  if (trigger === "Drought") {
    riskNum = Math.min(500, Math.max(0, Math.floor(((thresholdScaled - 100) * 500) / 4_900)));
  } else if (trigger === "Flood" && thresholdScaled < 15_000) {
    riskNum = Math.min(500, Math.max(0, Math.floor(((15_000 - thresholdScaled) * 500) / 13_000)));
  } else if (trigger === "Heatwave" && thresholdScaled < 4_500) {
    riskNum = Math.min(500, Math.max(0, Math.floor(((4_500 - thresholdScaled) * 500) / 2_000)));
  }

  const totalBps = baseBps + durationBps + BigInt(riskNum);
  const raw = (coverageStroops * totalBps) / BigInt(10_000);
  return raw > BigInt(1) ? raw : BigInt(1);
}

export function formatStroops(stroops: bigint | number | string, decimals = 2): string {
  const val = typeof stroops === "bigint" ? stroops : BigInt(stroops);
  const sign = val < BigInt(0) ? "-" : "";
  const abs = val < BigInt(0) ? -val : val;
  const whole = abs / BigInt(10_000_000);
  const frac = abs % BigInt(10_000_000);
  const fracStr = frac.toString().padStart(7, "0").slice(0, decimals);
  const wholeNum = Number(whole).toLocaleString("en-US");
  return decimals > 0 ? `${sign}${wholeNum}.${fracStr}` : `${sign}${wholeNum}`;
}

export function stroopsToDecimalString(stroops: bigint): string {
  const sign = stroops < BigInt(0) ? "-" : "";
  const abs = stroops < BigInt(0) ? -stroops : stroops;
  const whole = abs / BigInt(10_000_000);
  const frac = (abs % BigInt(10_000_000)).toString().padStart(7, "0").replace(/0+$/, "");
  return frac ? `${sign}${whole.toString()}.${frac}` : `${sign}${whole.toString()}`;
}

export function parseXlmToStroops(xlm: string): bigint {
  const trimmed = xlm.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return BigInt(0);
  const [wholePart, fracPart = ""] = trimmed.split(".");
  const paddedFrac = (fracPart + "0000000").slice(0, 7);
  const stroops = BigInt(wholePart) * BigInt(10_000_000) + BigInt(paddedFrac);
  return stroops > BigInt(0) ? stroops : BigInt(0);
}
