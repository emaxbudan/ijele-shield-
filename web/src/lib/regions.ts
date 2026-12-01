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

/**
 * Mirrors the on-chain Soroban `quote_premium` formula (in stroops).
 */
export function estimatePremiumStroops(
  trigger: TriggerTypeKey,
  coverageStroops: bigint,
  durationSecs: number
): bigint {
  if (coverageStroops <= BigInt(0)) return BigInt(0);
  const baseBps =
    trigger === "Drought" ? BigInt(800) : trigger === "Flood" ? BigInt(600) : BigInt(700);
  const weeks = BigInt(Math.floor(durationSecs / 604_800));
  const durationBps = weeks * BigInt(50) > BigInt(400) ? BigInt(400) : weeks * BigInt(50);
  const totalBps = baseBps + durationBps;
  const raw = (coverageStroops * totalBps) / BigInt(10_000);
  return raw > BigInt(1) ? raw : BigInt(1);
}

export function formatStroops(stroops: bigint | number | string, decimals = 2): string {
  const val = typeof stroops === "bigint" ? stroops : BigInt(stroops);
  const whole = val / BigInt(10_000_000);
  const frac = val % BigInt(10_000_000);
  const fracStr = frac.toString().padStart(7, "0").slice(0, decimals);
  const wholeNum = Number(whole).toLocaleString("en-US");
  return decimals > 0 ? `${wholeNum}.${fracStr}` : wholeNum;
}

export function parseXlmToStroops(xlm: string): bigint {
  const num = Number(xlm);
  if (!Number.isFinite(num) || num <= 0) return BigInt(0);
  return BigInt(Math.round(num * 10_000_000));
}
