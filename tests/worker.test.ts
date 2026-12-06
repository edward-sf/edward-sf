import { describe, it, expect } from "vitest";
import worker, { type Env } from "../worker/index.js";
import type { Manifest } from "../src/types.js";

function createMockEnv(files: Record<string, string>): Env {
  return {
    ASSETS: {
      fetch: async (input: RequestInfo | URL) => {
        const url = new URL(
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url
        );
        const body = files[url.pathname];
        if (body === undefined) return new Response("Not Found", { status: 404 });
        const ct = url.pathname.endsWith(".json")
          ? "application/json"
          : "image/svg+xml; charset=utf-8";
        return new Response(body, { status: 200, headers: { "Content-Type": ct } });
      },
    } as unknown as Fetcher,
  };
}

const manifest: Manifest = {
  buildHash: "abc123def456",
  scenes: {
    "autumn-dusk": { key: "autumn-dusk", file: "autumn-dusk.svg", bytes: 42, hash: "111111111111" },
    "autumn-night": { key: "autumn-night", file: "autumn-night.svg", bytes: 44, hash: "222222222222" },
  },
};

const env = createMockEnv({
  "/manifest.json": JSON.stringify(manifest),
  "/autumn-dusk.svg": "<svg id='dusk'/>",
  "/autumn-night.svg": "<svg id='night'/>",
});

describe("Cloudflare Worker", () => {
  it("serves resolved SVG with cache, ETag, and debug headers for GET /desk.svg, GET /, and ?at= override", async () => {
    const res = await worker.fetch(
      new Request("https://desk.workers.dev/desk.svg?at=2026-10-15T21:00:00-07:00"),
      env
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toBe(
      "public, max-age=0, s-maxage=60, stale-while-revalidate=30"
    );
    expect(res.headers.get("ETag")).toBe('"autumn-night-222222222222"');
    expect(res.headers.get("X-Desk-Scene")).toBe("autumn-night");
    expect(res.headers.get("X-Desk-Fallback")).toBe("false");
    expect(await res.text()).toBe("<svg id='night'/>");

    const rootRes = await worker.fetch(
      new Request("https://desk.workers.dev/?at=2026-10-15T18:00:00-07:00"),
      env
    );
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get("X-Desk-Scene")).toBe("autumn-dusk");
  });

  it("supports season/time/holiday overrides and reports fallback accurately", async () => {
    const res = await worker.fetch(
      new Request("https://desk.workers.dev/desk.svg?season=winter&time=night&holiday=christmas"),
      env
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Desk-Scene")).toBe("autumn-night");
    expect(res.headers.get("X-Desk-Fallback")).toBe("true");
  });

  it("handles HEAD and If-None-Match 304 responses (Review Focus #3)", async () => {
    const headRes = await worker.fetch(
      new Request("https://desk.workers.dev/desk.svg?season=autumn&time=dusk", { method: "HEAD" }),
      env
    );
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get("ETag")).toBe('"autumn-dusk-111111111111"');
    expect(await headRes.text()).toBe("");

    const notMod = await worker.fetch(
      new Request("https://desk.workers.dev/desk.svg?season=autumn&time=dusk", {
        headers: { "If-None-Match": '"autumn-dusk-111111111111"' },
      }),
      env
    );
    expect(notMod.status).toBe(304);
    expect(notMod.headers.get("Cache-Control")).toBe(
      "public, max-age=0, s-maxage=60, stale-while-revalidate=30"
    );
    expect(notMod.headers.get("ETag")).toBe('"autumn-dusk-111111111111"');
  });

  it("rejects malformed, calendar-overflow, timezone-less, or path-traversal preview parameters with 400 (Review Focus #2)", async () => {
    for (const q of [
      "?season=../../etc&time=night",
      "?season=autumn&time=midnight",
      "?season=autumn&time=dusk&holiday=bogus",
      "?at=not-a-date",
      "?at=2026-02-30T12:00:00Z",
      "?at=2026-10-15T18:00:00",
    ]) {
      const res = await worker.fetch(new Request(`https://desk.workers.dev/desk.svg${q}`), env);
      expect(res.status, q).toBe(400);
    }
  });

  it("returns structured JSON on GET /health, 404 on unknown routes, and 405 on unsupported methods", async () => {
    const health = await worker.fetch(
      new Request("https://desk.workers.dev/health?at=2026-12-20T12:00:00-08:00"),
      env
    );
    expect(health.status).toBe(200);
    expect(health.headers.get("Cache-Control")).toBe("no-store");
    const body = (await health.json()) as Record<string, unknown>;
    expect(body.idealKey).toBe("winter-day-christmas");
    expect(body.resolvedKey).toBe("autumn-dusk");
    expect(body.fallback).toBe(true);

    const missing = await worker.fetch(new Request("https://desk.workers.dev/unknown"), env);
    expect(missing.status).toBe(404);

    const postRes = await worker.fetch(
      new Request("https://desk.workers.dev/desk.svg", { method: "POST" }),
      env
    );
    expect(postRes.status).toBe(405);
  });

  it("returns structured 500 JSON when ASSETS.fetch throws or manifest is malformed", async () => {
    const throwingEnv: Env = {
      ASSETS: {
        fetch: async () => {
          throw new Error("simulated asset outage");
        },
      } as unknown as Fetcher,
    };
    const errRes = await worker.fetch(new Request("https://desk.workers.dev/desk.svg"), throwingEnv);
    expect(errRes.status).toBe(500);
    expect(await errRes.json()).toEqual({ error: "Internal Server Error" });

    let cancelled = false;
    const notFoundManifestEnv: Env = {
      ASSETS: {
        fetch: async () =>
          new Response(
            new ReadableStream({
              cancel() {
                cancelled = true;
              },
            }),
            { status: 404 }
          ),
      } as unknown as Fetcher,
    };
    const missingManifestRes = await worker.fetch(
      new Request("https://desk.workers.dev/desk.svg"),
      notFoundManifestEnv
    );
    expect(missingManifestRes.status).toBe(500);
    expect(cancelled).toBe(true);
  });
});
