import {
  HOLIDAYS,
  SEASONS,
  TIMES_OF_DAY,
  type Holiday,
  type Manifest,
  type SceneKey,
  type Season,
  type TimeOfDay,
} from "../src/types.js";
import {
  resolveSchedule,
  selectSceneWithFallback,
  type PacificDateTime,
} from "../src/schedule.js";

export type Env = Cloudflare.Env;

const SVG_CACHE_CONTROL = "public, max-age=0, s-maxage=60, stale-while-revalidate=30";
const ISO_TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2}))?$/;
const SAFE_SVG_FILE_RE = /^[a-z0-9-]+\.svg$/;

function parseIsoTimestamp(raw: string): Date | null {
  const m = ISO_TIMESTAMP_RE.exec(raw);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() + 1 !== month ||
    calendarCheck.getUTCDate() !== day
  ) {
    return null;
  }

  if (m[4] !== undefined) {
    const hour = Number(m[4]);
    const minute = Number(m[5]);
    const second = m[6] !== undefined ? Number(m[6]) : 0;
    if (hour > 23 || minute > 59 || second > 59) return null;
    const tz = m[7];
    if (tz !== "Z") {
      const clean = tz.replace(":", "");
      const offH = Number(clean.slice(1, 3));
      const offM = Number(clean.slice(3, 5));
      if (offH > 23 || offM > 59) return null;
    }
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  return new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
}

interface ResolvedQuery {
  pacific: PacificDateTime;
  season: Season;
  timeOfDay: TimeOfDay;
  holiday: Holiday | null;
  idealKey: SceneKey;
}

type QueryParseResult =
  | { ok: true; value: ResolvedQuery }
  | { ok: false; error: string };

function isInList<T extends string>(list: readonly T[], value: string): value is T {
  return (list as readonly string[]).includes(value);
}

function parseQueryOverrides(searchParams: URLSearchParams): QueryParseResult {
  const atRaw = searchParams.get("at");
  const seasonRaw = searchParams.get("season");
  const timeRaw = searchParams.get("time");
  const holidayRaw = searchParams.get("holiday");

  let targetDate = new Date();
  if (atRaw !== null) {
    const trimmed = atRaw.trim();
    const parsed = parseIsoTimestamp(trimmed);
    if (!parsed) {
      return {
        ok: false,
        error: `Invalid "at" timestamp: expected valid calendar ISO-8601 date or timestamp with timezone offset`,
      };
    }
    targetDate = parsed;
  }

  const scheduled = resolveSchedule(targetDate);
  let season: Season = scheduled.season;
  let timeOfDay: TimeOfDay = scheduled.timeOfDay;
  let holiday: Holiday | null = scheduled.holiday;

  if (seasonRaw !== null) {
    if (!isInList(SEASONS, seasonRaw)) {
      return { ok: false, error: `Invalid "season" parameter: must be one of ${SEASONS.join(", ")}` };
    }
    season = seasonRaw;
  }

  if (timeRaw !== null) {
    if (!isInList(TIMES_OF_DAY, timeRaw)) {
      return { ok: false, error: `Invalid "time" parameter: must be one of ${TIMES_OF_DAY.join(", ")}` };
    }
    timeOfDay = timeRaw;
  }

  if (holidayRaw !== null) {
    if (holidayRaw === "none") {
      holiday = null;
    } else if (isInList(HOLIDAYS, holidayRaw)) {
      holiday = holidayRaw;
    } else {
      return {
        ok: false,
        error: `Invalid "holiday" parameter: must be "none" or one of ${HOLIDAYS.join(", ")}`,
      };
    }
  } else if (seasonRaw !== null || timeRaw !== null) {
    // Explicit season/time preview without holiday param previews the base scene deterministically
    holiday = null;
  }

  const idealKey: SceneKey = holiday
    ? `${season}-${timeOfDay}-${holiday}`
    : `${season}-${timeOfDay}`;

  return {
    ok: true,
    value: {
      pacific: scheduled.pacific,
      season,
      timeOfDay,
      holiday,
      idealKey,
    },
  };
}

function matchesIfNoneMatch(headerValue: string | null, etag: string): boolean {
  if (!headerValue) return false;
  const trimmed = headerValue.trim();
  if (trimmed === "*") return true;
  return trimmed
    .split(",")
    .map((part) => part.trim().replace(/^W\//, ""))
    .includes(etag);
}

function jsonResponse(
  payload: Record<string, unknown>,
  status: number,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function logRequest(fields: {
  route: string;
  method: string;
  idealKey: string | null;
  resolvedKey: string | null;
  fallback: boolean | null;
  status: number;
}): void {
  console.log(JSON.stringify(fields));
}

async function fetchManifest(env: Env): Promise<Manifest | null> {
  const res = await env.ASSETS.fetch(new Request("https://assets.local/manifest.json"));
  if (!res.ok) {
    await res.body?.cancel();
    return null;
  }
  return (await res.json()) as Manifest;
}

async function handleRequest(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const route = url.pathname;
    const method = request.method;

    if (route === "/health") {
      if (method !== "GET") {
        logRequest({ route, method, idealKey: null, resolvedKey: null, fallback: null, status: 405 });
        return jsonResponse({ error: "Method Not Allowed" }, 405, { Allow: "GET" });
      }

      const parsed = parseQueryOverrides(url.searchParams);
      if (!parsed.ok) {
        logRequest({ route, method, idealKey: null, resolvedKey: null, fallback: null, status: 400 });
        return jsonResponse({ error: parsed.error }, 400);
      }

      const manifest = await fetchManifest(env);
      if (!manifest) {
        logRequest({
          route,
          method,
          idealKey: parsed.value.idealKey,
          resolvedKey: null,
          fallback: null,
          status: 500,
        });
        return jsonResponse({ error: "Scene manifest unavailable" }, 500);
      }

      const availableScenes = Object.keys(manifest.scenes).sort();
      const selected = selectSceneWithFallback(
        {
          season: parsed.value.season,
          timeOfDay: parsed.value.timeOfDay,
          holiday: parsed.value.holiday,
        },
        new Set(availableScenes)
      );

      logRequest({
        route,
        method,
        idealKey: selected.idealKey,
        resolvedKey: selected.key,
        fallback: selected.fallback,
        status: 200,
      });

      return jsonResponse(
        {
          pacific: parsed.value.pacific,
          idealKey: selected.idealKey,
          resolvedKey: selected.key,
          fallback: selected.fallback,
          availableScenes,
        },
        200
      );
    }

    if (route === "/" || route === "/desk.svg") {
      if (method !== "GET" && method !== "HEAD") {
        logRequest({ route, method, idealKey: null, resolvedKey: null, fallback: null, status: 405 });
        return jsonResponse({ error: "Method Not Allowed" }, 405, { Allow: "GET, HEAD" });
      }

      const parsed = parseQueryOverrides(url.searchParams);
      if (!parsed.ok) {
        logRequest({ route, method, idealKey: null, resolvedKey: null, fallback: null, status: 400 });
        return jsonResponse({ error: parsed.error }, 400);
      }

      const manifest = await fetchManifest(env);
      if (!manifest) {
        logRequest({
          route,
          method,
          idealKey: parsed.value.idealKey,
          resolvedKey: null,
          fallback: null,
          status: 500,
        });
        return jsonResponse({ error: "Scene manifest unavailable" }, 500);
      }

      const availableKeys = new Set(Object.keys(manifest.scenes));
      const selected = selectSceneWithFallback(
        {
          season: parsed.value.season,
          timeOfDay: parsed.value.timeOfDay,
          holiday: parsed.value.holiday,
        },
        availableKeys
      );

      const entry = manifest.scenes[selected.key];
      if (!entry || !SAFE_SVG_FILE_RE.test(entry.file)) {
        logRequest({
          route,
          method,
          idealKey: selected.idealKey,
          resolvedKey: selected.key,
          fallback: selected.fallback,
          status: 500,
        });
        return jsonResponse({ error: "Resolved scene manifest entry invalid" }, 500);
      }

      const etag = `"${selected.key}-${entry.hash}"`;
      const commonHeaders = {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": SVG_CACHE_CONTROL,
        ETag: etag,
        "X-Desk-Scene": selected.key,
        "X-Desk-Fallback": String(selected.fallback),
      };

      if (matchesIfNoneMatch(request.headers.get("If-None-Match"), etag)) {
        logRequest({
          route,
          method,
          idealKey: selected.idealKey,
          resolvedKey: selected.key,
          fallback: selected.fallback,
          status: 304,
        });
        return new Response(null, {
          status: 304,
          headers: {
            "Cache-Control": SVG_CACHE_CONTROL,
            ETag: etag,
            "X-Desk-Scene": selected.key,
            "X-Desk-Fallback": String(selected.fallback),
          },
        });
      }

      const assetRes = await env.ASSETS.fetch(new Request(`https://assets.local/${entry.file}`));
      if (!assetRes.ok) {
        await assetRes.body?.cancel();
        logRequest({
          route,
          method,
          idealKey: selected.idealKey,
          resolvedKey: selected.key,
          fallback: selected.fallback,
          status: 500,
        });
        return jsonResponse({ error: "Resolved scene asset missing" }, 500);
      }

      logRequest({
        route,
        method,
        idealKey: selected.idealKey,
        resolvedKey: selected.key,
        fallback: selected.fallback,
        status: 200,
      });

      if (method === "HEAD") {
        await assetRes.body?.cancel();
        return new Response(null, { status: 200, headers: commonHeaders });
      }

      return new Response(assetRes.body, { status: 200, headers: commonHeaders });
    }

    logRequest({ route, method, idealKey: null, resolvedKey: null, fallback: null, status: 404 });
    return jsonResponse({ error: "Not Found" }, 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handleRequest(request, env);
    } catch (err) {
      let route = "/";
      try {
        route = new URL(request.url).pathname;
      } catch {
        // Fallback if request URL is malformed
      }
      console.error(
        JSON.stringify({
          route,
          method: request.method,
          error: err instanceof Error ? err.message : String(err),
          status: 500,
        })
      );
      return jsonResponse({ error: "Internal Server Error" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
