import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, api, readAllPages, toApiError } from "./client";

describe("API error handling", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("maps problem details to field errors and keeps the request id", async () => {
    const res = new Response(
      JSON.stringify({
        title: "Validation failed",
        status: 422,
        detail: "ash: must not be negative",
        request_id: "abc123",
        errors: [{ field: "ash", loc: ["body", "ash"], message: "must not be negative", type: "x" }],
      }),
      { status: 422, headers: { "content-type": "application/problem+json" } },
    );
    const e = await toApiError(res);
    expect(e.status).toBe(422);
    expect(e.fieldErrors).toEqual({ ash: "must not be negative" });
    expect(e.requestId).toBe("abc123");
    expect(e.message).toBe("ash: must not be negative");
  });

  it("falls back to the response header for non-JSON errors", async () => {
    const res = new Response("<html>bad gateway</html>", { status: 502, statusText: "Bad Gateway", headers: { "x-request-id": "hdr1" } });
    const e = await toApiError(res);
    expect(e.requestId).toBe("hdr1");
    expect(e.message).toContain("502");
  });

  it("reports an unreachable backend as status 0", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    await expect(api.health()).rejects.toMatchObject({ status: 0 });
    await expect(api.health()).rejects.toBeInstanceOf(ApiError);
  });
});

describe("reading every stored run", () => {
  afterEach(() => vi.unstubAllGlobals());
  const rows = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${from + i}` }));

  it("reads page after page until a short page, in order", async () => {
    const all = rows(0, 5);
    const page = vi.fn(async (offset: number) => all.slice(offset, offset + 2));
    expect((await readAllPages(page, 2)).map((r) => r.id)).toEqual(["r0", "r1", "r2", "r3", "r4"]);
    expect(page.mock.calls.map(([o]) => o)).toEqual([0, 2, 4]);
  });

  it("stops when a page adds nothing new (a backend that ignores the offset)", async () => {
    const page = vi.fn(async () => rows(0, 2));
    expect((await readAllPages(page, 2)).map((r) => r.id)).toEqual(["r0", "r1"]);
    expect(page).toHaveBeenCalledTimes(2);
  });

  it("asks the runs endpoint for the largest page with an offset", async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify([]), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await api.allRuns("pyrolysis");
    await api.allRunsFull();
    expect(fetchMock.mock.calls.map(([u]) => u)).toEqual([
      "/api/v1/runs?limit=500&offset=0&kind=pyrolysis",
      "/api/v1/runs/full?limit=200&offset=0",
    ]);
  });
});
