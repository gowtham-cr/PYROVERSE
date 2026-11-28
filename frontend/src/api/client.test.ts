import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, api, toApiError } from "./client";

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
