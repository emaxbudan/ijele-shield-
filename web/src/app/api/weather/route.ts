import { NextRequest, NextResponse } from "next/server";

export interface WeatherTelemetry {
  latitude: number;
  longitude: number;
  currentTempC: number;
  currentPrecipMm: number;
  sevenDayPrecipSumMm: number;
  sevenDayMaxTempC: number;
  daily: {
    date: string;
    precipSumMm: number;
    tempMaxC: number;
  }[];
  fetchedAt: string;
}

export async function fetchOpenMeteo(lat: number, lon: number): Promise<WeatherTelemetry> {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", lat.toFixed(4));
  url.searchParams.set("longitude", lon.toFixed(4));
  url.searchParams.set("current", "temperature_2m,precipitation");
  url.searchParams.set("daily", "precipitation_sum,temperature_2m_max");
  url.searchParams.set("forecast_days", "7");
  url.searchParams.set("timezone", "UTC");

  const res = await fetch(url.toString(), { next: { revalidate: 120 } });
  if (!res.ok) {
    throw new Error(`Open-Meteo returned HTTP ${res.status}`);
  }

  const data = await res.json();
  const times: string[] = data?.daily?.time ?? [];
  const precips: number[] = data?.daily?.precipitation_sum ?? [];
  const temps: number[] = data?.daily?.temperature_2m_max ?? [];

  const daily = times.map((date, idx) => ({
    date,
    precipSumMm: Number(precips[idx] ?? 0),
    tempMaxC: Number(temps[idx] ?? 0),
  }));

  const sevenDayPrecipSumMm = Number(
    daily.reduce((acc, d) => acc + d.precipSumMm, 0).toFixed(2)
  );
  const sevenDayMaxTempC =
    daily.length > 0 ? Math.max(...daily.map((d) => d.tempMaxC)) : 0;

  return {
    latitude: Number(data?.latitude ?? lat),
    longitude: Number(data?.longitude ?? lon),
    currentTempC: Number(data?.current?.temperature_2m ?? 0),
    currentPrecipMm: Number(data?.current?.precipitation ?? 0),
    sevenDayPrecipSumMm,
    sevenDayMaxTempC,
    daily,
    fetchedAt: new Date().toISOString(),
  };
}

export interface ObservedWeather {
  precipSumMm: number;
  maxTempC: number;
  windowStartIso: string;
  windowEndIso: string;
  dataPoints: number;
  source: "open-meteo-observed";
}

function formatUtcDate(tsSecs: number): string {
  return new Date(tsSecs * 1000).toISOString().slice(0, 10);
}

/**
 * Fetch observed weather strictly within [startTs, min(now, endTs)] from Open-Meteo.
 * Uses the Archive API for windows older than 60 days, otherwise the Forecast API with past dates.
 */
export async function fetchHistoricalWeather(
  lat: number,
  lon: number,
  startTs: number,
  endTs: number
): Promise<ObservedWeather> {
  const nowSecs = Math.floor(Date.now() / 1000);
  const effectiveEndTs = Math.max(startTs, Math.min(nowSecs, endTs));
  const sixtyDaysAgo = nowSecs - 60 * 86_400;
  const isArchive = startTs < sixtyDaysAgo;

  const baseUrl = isArchive
    ? "https://archive-api.open-meteo.com/v1/archive"
    : "https://api.open-meteo.com/v1/forecast";

  const url = new URL(baseUrl);
  url.searchParams.set("latitude", lat.toFixed(4));
  url.searchParams.set("longitude", lon.toFixed(4));
  url.searchParams.set("start_date", formatUtcDate(startTs));
  url.searchParams.set("end_date", formatUtcDate(effectiveEndTs));
  url.searchParams.set("hourly", "temperature_2m,precipitation");
  if (!isArchive) {
    url.searchParams.set("current", "temperature_2m,precipitation");
  }
  url.searchParams.set("timezone", "UTC");

  const res = await fetch(url.toString(), { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`Open-Meteo observed data returned HTTP ${res.status}`);
  }

  const data = await res.json();
  const hourlyTimes: string[] = data?.hourly?.time ?? [];
  const hourlyTemps: (number | null)[] = data?.hourly?.temperature_2m ?? [];
  const hourlyPrecips: (number | null)[] = data?.hourly?.precipitation ?? [];

  let precipSum = 0;
  let maxTemp = -Infinity;
  let count = 0;

  for (let i = 0; i < hourlyTimes.length; i++) {
    const pointTs = Math.floor(Date.parse(`${hourlyTimes[i]}Z`) / 1000);
    if (!Number.isFinite(pointTs) || pointTs < startTs || pointTs > effectiveEndTs) {
      continue;
    }
    const p = hourlyPrecips[i];
    const t = hourlyTemps[i];
    if (typeof p === "number" && Number.isFinite(p)) {
      precipSum += p;
    }
    if (typeof t === "number" && Number.isFinite(t) && t > maxTemp) {
      maxTemp = t;
    }
    count++;
  }

  // Sub-hour windows (e.g. 2-minute testnet demo) may not contain an hourly boundary.
  if (count === 0) {
    const curPrecip = Number(data?.current?.precipitation ?? 0);
    const curTemp = Number(data?.current?.temperature_2m ?? 0);
    precipSum = Number.isFinite(curPrecip) ? curPrecip : 0;
    maxTemp = Number.isFinite(curTemp) ? curTemp : 0;
  } else if (maxTemp === -Infinity) {
    maxTemp = 0;
  }

  return {
    precipSumMm: Number(precipSum.toFixed(2)),
    maxTempC: Number(maxTemp.toFixed(2)),
    windowStartIso: new Date(startTs * 1000).toISOString(),
    windowEndIso: new Date(effectiveEndTs * 1000).toISOString(),
    dataPoints: count,
    source: "open-meteo-observed",
  };
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const latStr = searchParams.get("lat");
  const lonStr = searchParams.get("lon");

  const lat = Number(latStr);
  const lon = Number(lonStr);

  if (
    latStr === null ||
    lonStr === null ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < -90 ||
    lat > 90 ||
    lon < -180 ||
    lon > 180
  ) {
    return NextResponse.json(
      { error: "Valid lat (-90..90) and lon (-180..180) query params are required." },
      { status: 400 }
    );
  }

  try {
    const telemetry = await fetchOpenMeteo(lat, lon);
    return NextResponse.json(telemetry);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to fetch Open-Meteo data.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
