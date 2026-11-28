import { vi } from "vitest";

type Handler = (body: unknown, url: string) => { status?: number; json: unknown };

/** Route fetch calls by "METHOD /path" (query string ignored). Unmatched calls return 404. */
export function mockApi(routes: Record<string, Handler | unknown>) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const path = url.split("?")[0]!;
    const method = (init?.method ?? "GET").toUpperCase();
    const route = routes[`${method} ${path}`];
    if (route === undefined) return new Response(JSON.stringify({ detail: "not mocked" }), { status: 404 });
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const res = typeof route === "function" ? (route as Handler)(body, url) : { json: route };
    return new Response(JSON.stringify(res.json), { status: res.status ?? 200 });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

export const HEALTHY = {
  status: "ok",
  api_version: "0.0.1",
  sim_version: "0.0.1",
  code_version: "abc123",
  environment: "test",
  components: { database: { status: "ok" }, queue: { status: "ok" } },
};
