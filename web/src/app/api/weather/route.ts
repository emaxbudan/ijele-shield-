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
