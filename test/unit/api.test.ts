import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ApiClient,
  SESSION_ENDED_MESSAGE,
  SESSION_SCOPE_HINT,
  SuperflowApiError,
  UNAUTHORIZED_MESSAGE,
  hasUnsafePathSegments,
  isUnsafePathParam,
  timeoutFor,
  toApiError,
} from "../../src/client/api.ts";
import { errorResult } from "../../src/lib/format.ts";
import { createLogger, redact } from "../../src/lib/logger.ts";
import { VERSION } from "../../src/version.ts";
import { BASE, TEST_KEY, fail, ok, on, recorded, useMsw } from "../helpers/harness.ts";

useMsw();

function client(overrides: Partial<ConstructorParameters<typeof ApiClient>[0]> = {}) {
  const sleeps: number[] = [];
  const api = new ApiClient({
    apiKey: TEST_KEY,
    baseUrl: BASE,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    ...overrides,
  });
  return { api, sleeps };
}

async function rejection(promise: Promise<unknown>): Promise<SuperflowApiError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(SuperflowApiError);
    return error as SuperflowApiError;
  }
  throw new Error("expected the call to fail");
}

/** A fetch that answers with the given responses in order (the last one repeats). */
function scriptedFetch(...steps: Array<() => Response | Promise<Response>>) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    const step = steps[Math.min(calls.length - 1, steps.length - 1)];
    if (!step) throw new Error("no step");
    return step();
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ApiClient headers", () => {
  it("sends bearer auth, Accept and the superflow-mcp User-Agent", async () => {
    on("get", "/me", ok({}));
    await client().api.call("getMe");
    const headers = recorded[0]?.headers;
    expect(headers?.get("authorization")).toBe(`Bearer ${TEST_KEY}`);
    expect(headers?.get("accept")).toBe("application/json");
    expect(headers?.get("user-agent")).toBe(`superflow-mcp/${VERSION}`);
    expect(headers?.get("content-type")).toBeNull();
  });

  it("sends JSON bodies with a content type", async () => {
    on("post", "/comments/:comment/resolve", ok({ changed: true }));
    await client().api.call("resolveComment", { path: { comment: "cmt_1" }, body: { note: "done" } });
    expect(recorded[0]?.headers.get("content-type")).toBe("application/json");
    expect(recorded[0]?.body).toEqual({ note: "done" });
  });
});

describe("ApiClient URL building", () => {
  const { api } = client();

  it("comma-joins arrays, writes booleans and numbers, and drops empty values", () => {
    const url = api.buildUrl("listComments", {
      query: {
        status: ["open", "In progress"],
        tags: [],
        has_replies: false,
        unanswered: true,
        limit: 25,
        project: undefined,
        cursor: null,
        query: "a&b=c",
      },
    });
    expect(url).toBe(`${BASE}/comments?status=open,In%20progress&has_replies=false&unanswered=true&limit=25&query=a%26b%3Dc`);
  });

  it("encodes a comma inside one array value so it is not split", () => {
    expect(api.buildUrl("listComments", { query: { tags: ["copy, legal", "seo"] } })).toBe(
      `${BASE}/comments?tags=copy%2C%20legal,seo`,
    );
  });

  it("URL-encodes path parameters", () => {
    expect(api.buildUrl("listProjectPages", { path: { project: "Acme Dental/EU" } })).toBe(
      `${BASE}/projects/Acme%20Dental%2FEU/pages`,
    );
    expect(api.buildUrl("getComment", { path: { comment: "https://acme.com/p?scommentId=8f3k2#top" } })).toBe(
      `${BASE}/comments/https%3A%2F%2Facme.com%2Fp%3FscommentId%3D8f3k2%23top`,
    );
  });

  it("refuses to build a URL with a missing path parameter", () => {
    expect(() => api.buildUrl("getComment", {})).toThrow(/Missing comment/);
  });

  it("rejects dot segments, backslashes, null bytes and encoded traversal in path parameters before fetch (R-04)", async () => {
    const unsafe = [
      ".",
      "..",
      " .. ",
      "%2e",
      "%2e%2e",
      "%2E%2E",
      ".%2e",
      "%252e%252e",
      "a/../b",
      "a/./b",
      "https://acme.com/../admin",
      "a%2f..%2fb",
      "prj\\admin",
      "%5c",
      "%255c",
      "cmt_1\0bad",
      "%00",
      "bad%ZZ",
    ];
    const scripted = scriptedFetch(() => new Response("{}", { status: 200 }));
    const guarded = client({ fetch: scripted.fetch }).api;
    for (const value of unsafe) {
      expect(isUnsafePathParam(value), value).toBe(true);
      expect(() => guarded.buildUrl("removePage", { path: { project: "prj_1", page: value } }), value).toThrow(SuperflowApiError);
      const err = await rejection(guarded.call("removePage", { path: { project: "prj_1", page: value } }));
      expect(err.code, value).toBe("invalid");
    }
    expect(scripted.calls).toHaveLength(0);
    expect(hasUnsafePathSegments("/v1/projects/prj_1/pages/..")).toBe(true);
    expect(hasUnsafePathSegments("/v1/projects//pages")).toBe(true);
    expect(hasUnsafePathSegments("/v1/projects/prj_1/pages/https%3A%2F%2Facme.com%2Fpricing")).toBe(false);
  });
});

describe("ApiClient retries", () => {
  it("honors a Retry-After of up to 10 seconds on 429", async () => {
    on("get", "/me", fail(429, { code: "rate_limited", message: "slow down" }, { "Retry-After": "7" }), ok({ ok: 1 }));
    const { api, sleeps } = client();
    await expect(api.call("getMe")).resolves.toEqual({ ok: 1 });
    expect(sleeps).toEqual([7_000]);
  });

  it("does not retry when Retry-After is past the 10 second cap: rate_limited with the reset time", async () => {
    on("get", "/me", fail(429, { code: "rate_limited", message: "slow down", hint: "Slow down." }, { "Retry-After": "120" }), ok({ ok: 1 }));
    const { api, sleeps } = client();
    const before = Date.now();
    const error = await rejection(api.call("getMe"));
    expect(error.code).toBe("rate_limited");
    expect(sleeps).toEqual([]);
    expect(recorded).toHaveLength(1);
    expect(error.hint).toMatch(/^Slow down\. The limit resets in about 120 seconds \(.+\)\. Wait until then before trying again\.$/);
    const reset = Date.parse(error.resetAt ?? "");
    expect(reset - before).toBeGreaterThanOrEqual(119_000);
    expect(reset - before).toBeLessThanOrEqual(121_000);
    expect(error.toJSON().reset_at).toBe(error.resetAt);
  });

  it("backs off 500 ms then 1500 ms on 429 without Retry-After, then fails with a hint", async () => {
    on("get", "/me", () => new Response("", { status: 429 }));
    const { api, sleeps } = client();
    const error = await rejection(api.call("getMe"));
    expect(error.code).toBe("rate_limited");
    expect(sleeps).toEqual([500, 1500]);
    expect(recorded).toHaveLength(3);
  });

  it("retries 429 on writes too, because the API did not run the request", async () => {
    on("patch", "/comments/:comment", fail(429, { code: "rate_limited", message: "slow" }), ok({ id: "cmt_1" }));
    const { api } = client();
    await expect(api.call("updateComment", { path: { comment: "cmt_1" }, body: { priority: "low" } })).resolves.toEqual({ id: "cmt_1" });
    expect(recorded).toHaveLength(2);
  });

  it("retries GETs on 502, 503 and 504 with 500 ms then 1500 ms backoff", async () => {
    on(
      "get",
      "/me",
      () => new Response("", { status: 502 }),
      () => new Response("", { status: 504 }),
      ok({ ok: true }),
    );
    const { api, sleeps } = client();
    await expect(api.call("getMe")).resolves.toEqual({ ok: true });
    expect(sleeps).toEqual([500, 1500]);
  });

  it("gives up on a GET after two 503 retries with code upstream", async () => {
    on("get", "/me", () => new Response("", { status: 503 }));
    const { api } = client();
    const error = await rejection(api.call("getMe"));
    expect(error.code).toBe("upstream");
    expect(recorded).toHaveLength(3);
  });

  it("does not retry a POST without an idempotency key on 503", async () => {
    on("post", "/comments/:comment/resolve", () => new Response("", { status: 503 }));
    const { api, sleeps } = client();
    const error = await rejection(api.call("resolveComment", { path: { comment: "cmt_1" }, body: {} }));
    expect(error.code).toBe("upstream");
    expect(recorded).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("hands back the idempotency key when a keyed POST still fails upstream after its retries", async () => {
    on("post", "/comments", () => new Response("", { status: 503 }));
    const { api } = client();
    const error = await rejection(api.call("createComment", { body: { text: "x", idempotency_key: "k-503" } }));
    expect(recorded).toHaveLength(3);
    expect(error.idempotencyKey).toBe("k-503");
    expect(error.hint).toContain('idempotency_key "k-503"');
  });

  it("retries a POST that carries an idempotency key on 503", async () => {
    on("post", "/comments", () => new Response("", { status: 503 }), ok({ id: "cmt_1" }, 201));
    const { api } = client();
    await expect(api.call("createComment", { body: { text: "x", idempotency_key: "k1" } })).resolves.toEqual({ id: "cmt_1" });
    expect(recorded).toHaveLength(2);
  });

  it("retries GETs on network errors and maps the final failure to upstream", async () => {
    const scripted = scriptedFetch(() => {
      throw new TypeError("fetch failed");
    });
    const { api, sleeps } = client({ fetch: scripted.fetch });
    const error = await rejection(api.call("getMe"));
    expect(error.code).toBe("upstream");
    expect(error.message).toContain("Could not reach the Superflow API");
    expect(scripted.calls).toHaveLength(3);
    expect(sleeps).toEqual([500, 1500]);
  });

  it("does not retry a DELETE on a network error", async () => {
    const scripted = scriptedFetch(() => {
      throw new TypeError("fetch failed");
    });
    const { api } = client({ fetch: scripted.fetch });
    await rejection(api.call("deleteReply", { path: { reply: "rpl_a.b" } }));
    expect(scripted.calls).toHaveLength(1);
  });
});

describe("ApiClient timeouts", () => {
  function hangingFetch() {
    const calls: number[] = [];
    const fn = (_input: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        calls.push(Date.now());
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    return { fetch: fn as unknown as typeof fetch, calls };
  }

  it("times out after 30 s and does not retry", async () => {
    vi.useFakeTimers();
    const hanging = hangingFetch();
    const { api } = client({ fetch: hanging.fetch });
    const pending = rejection(api.call("getMe"));
    await vi.advanceTimersByTimeAsync(29_999);
    expect(hanging.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    const error = await pending;
    expect(error.code).toBe("upstream");
    expect(error.message).toBe("The Superflow API did not answer within 30 seconds.");
    expect(hanging.calls).toHaveLength(1);
  });

  it("allows 60 s for stats, export and bulk", async () => {
    vi.useFakeTimers();
    for (const operationId of ["getCommentStats", "exportComments", "bulkUpdateComments"] as const) {
      const hanging = hangingFetch();
      const { api } = client({ fetch: hanging.fetch });
      let settled = false;
      const pending = rejection(api.call(operationId, { body: operationId === "bulkUpdateComments" ? {} : undefined })).finally(
        () => {
          settled = true;
        },
      );
      await vi.advanceTimersByTimeAsync(30_000);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(30_000);
      const error = await pending;
      expect(error.message).toBe("The Superflow API did not answer within 60 seconds.");
    }
  });

  it("allows 90 s for tag rewrites and 60 s for tag lists, which scan the workspace's comments", async () => {
    for (const operationId of ["updateTag", "deleteTag", "mergeTags"] as const) expect(timeoutFor(operationId), operationId).toBe(90_000);
    for (const operationId of ["listTags", "listProjectTags"] as const) expect(timeoutFor(operationId), operationId).toBe(60_000);
    vi.useFakeTimers();
    const hanging = hangingFetch();
    const { api } = client({ fetch: hanging.fetch });
    let settled = false;
    const pending = rejection(api.call("updateTag", { path: { tag: "copy" }, body: { color: "#000000" } })).finally(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await pending).message).toBe("The Superflow API did not answer within 90 seconds.");
    expect(hanging.calls).toHaveLength(1);
  });

  it("hands back the idempotency key when a write times out, and says to retry with it", async () => {
    vi.useFakeTimers();
    const hanging = hangingFetch();
    const { api } = client({ fetch: hanging.fetch });
    const pending = rejection(api.call("createComment", { body: { text: "x", idempotency_key: "k-timeout" } }));
    await vi.advanceTimersByTimeAsync(30_000);
    const error = await pending;
    expect(error.code).toBe("upstream");
    expect(error.idempotencyKey).toBe("k-timeout");
    expect(error.hint).toContain('idempotency_key "k-timeout"');
    expect(error.hint).not.toContain("narrower filters");
    expect(hanging.calls).toHaveLength(1);
    const result = errorResult(error);
    expect((result.structuredContent as { error: { idempotency_key?: string } }).error.idempotency_key).toBe("k-timeout");
  });

  it("tells a timed-out write without a key to check before repeating, and a timed-out read to narrow it", async () => {
    vi.useFakeTimers();
    const write = client({ fetch: hangingFetch().fetch });
    const pendingWrite = rejection(write.api.call("updateComment", { path: { comment: "cmt_1" }, body: { priority: "high" } }));
    const read = client({ fetch: hangingFetch().fetch });
    const pendingRead = rejection(read.api.call("listComments"));
    await vi.advanceTimersByTimeAsync(30_000);
    const writeError = await pendingWrite;
    expect(writeError.idempotencyKey).toBeUndefined();
    expect(writeError.hint).toContain("Check first");
    const readError = await pendingRead;
    expect(readError.hint).toBe("Try again with narrower filters or a smaller limit.");
    expect(readError.idempotencyKey).toBeUndefined();
  });

  it("uses a timeout override when given", async () => {
    vi.useFakeTimers();
    const hanging = hangingFetch();
    const { api } = client({ fetch: hanging.fetch, timeoutMs: 100 });
    const pending = rejection(api.call("getMe"));
    await vi.advanceTimersByTimeAsync(100);
    expect((await pending).code).toBe("upstream");
  });
});

describe("error mapping", () => {
  it("uses the contract body when present", () => {
    const error = toApiError(
      409,
      JSON.stringify({ error: { code: "ambiguous", message: "Two matches.", hint: "Pick one.", candidates: [{ id: "a", name: "A" }] } }),
    );
    expect(error.toJSON()).toEqual({ code: "ambiguous", message: "Two matches.", hint: "Pick one.", candidates: [{ id: "a", name: "A" }] });
  });

  it.each([
    [401, "", "unauthorized"],
    [403, "", "forbidden"],
    [404, "<html>nope</html>", "not_found"],
    [409, JSON.stringify({ candidates: [{ id: "x", name: "X" }] }), "ambiguous"],
    [409, JSON.stringify({ message: "needs confirm: true" }), "needs_confirmation"],
    [429, "", "rate_limited"],
    [500, "", "upstream"],
    [503, "oops", "upstream"],
    [400, "", "invalid"],
    [422, "", "invalid"],
  ])("maps HTTP %i with an unknown body to %s", (status, body, code) => {
    expect(toApiError(status, body).code).toBe(code);
  });

  it("always uses the API key message for 401 and keeps the API's reason as the hint", () => {
    const error = toApiError(401, JSON.stringify({ error: { code: "unauthorized", message: "Token revoked.", hint: "", candidates: [] } }));
    expect(error.message).toBe(UNAUTHORIZED_MESSAGE);
    expect(error.hint).toBe("The API said: Token revoked.");
  });

  it("says the sign-in ended, not that a key was rejected, for a 401 on a login session", () => {
    const error = toApiError(401, JSON.stringify({ error: { code: "unauthorized", message: "Token revoked." } }), undefined, { signedIn: true });
    expect(error.message).toBe(SESSION_ENDED_MESSAGE);
    expect(error.message).toBe("Your Superflow sign-in expired or was revoked. Run npx -y @usesuperflow/mcp login.");
    expect(error.message).not.toContain("API key");
  });

  describe("401 with the API's own generic body (a revoked or unknown token)", () => {
    const revoked = JSON.stringify({
      error: { code: "unauthorized", message: "This connector token is not valid", hint: "Create a new key in Superflow under Settings > Integrations > API keys.", candidates: [] },
    });
    const count = (text: string, part: string) => text.split(part).length - 1;

    it("an API key gives the create-key advice exactly once, and no echo of the generic message", () => {
      const error = toApiError(401, revoked);
      expect(error.message).toBe(UNAUTHORIZED_MESSAGE);
      expect(error.hint).toBe("");
      const text = (errorResult(error).content[0] as { text: string }).text.split("\n")[0] ?? "";
      expect(text).toBe(`Error (unauthorized): ${UNAUTHORIZED_MESSAGE}`);
      expect(count(text, "Create a new key")).toBe(1);
      expect(count(text, "Settings > Integrations > API keys")).toBe(1);
    });

    it("a signed-in session says to sign in again, once, and never to create a key", async () => {
      const once = scriptedFetch(() => new Response(revoked, { status: 401, headers: { "content-type": "application/json" } }));
      const ended = { token: vi.fn(async () => "sf_at_old"), refresh: vi.fn(async () => null) };
      const error = await rejection(client({ fetch: once.fetch, tokenProvider: ended }).api.call("getMe"));
      expect(error.message).toBe(SESSION_ENDED_MESSAGE);
      expect(error.hint).toBe("");
      const text = (errorResult(error).content[0] as { text: string }).text.split("\n")[0] ?? "";
      expect(text).toBe(`Error (unauthorized): ${SESSION_ENDED_MESSAGE}`);
      expect(count(text, "@usesuperflow/mcp login")).toBe(1);
      expect(text).not.toContain("Create a new key");
    });

    it("keeps an expiry message for a key, and drops it for a sign-in (its message already says expired)", () => {
      const expired = JSON.stringify({ error: { code: "unauthorized", message: "This connector token has expired", hint: "Create a new key in Superflow under Settings > Integrations > API keys." } });
      const key = toApiError(401, expired);
      expect(key.hint).toBe("The API said: This connector token has expired");
      expect(count(`${key.message} ${key.hint}`, "Create a new key")).toBe(1);
      expect(toApiError(401, expired, undefined, { signedIn: true }).hint).toBe("");
    });

    it("keeps a message that says something else, without the API's hint", () => {
      const other = JSON.stringify({ error: { code: "unauthorized", message: "A Bearer token is required.", hint: "Create a new key in Superflow under Settings > Integrations > API keys." } });
      expect(toApiError(401, other).hint).toBe("The API said: A Bearer token is required.");
      expect(toApiError(401, other, undefined, { signedIn: true }).hint).toBe("The API said: A Bearer token is required.");
    });
  });

  it("403 without an API hint: scopes cannot be changed, so a new key or a new sign-in", () => {
    const error = toApiError(403, "");
    expect(error.hint).not.toMatch(/Change them/);
    expect(error.hint).toContain("cannot be added to an existing key or sign-in");
    expect(error.hint).toContain("create a key with the scope this needs");
    expect(error.hint).toContain("npx -y @usesuperflow/mcp login --scope");
  });

  it("403 on a login session keeps the API's hint and adds how to sign in with more scopes", () => {
    const body = JSON.stringify({ error: { code: "forbidden", message: "This key does not have the comments:write scope.", hint: "Create a key with the comments:write scope." } });
    const error = toApiError(403, body, undefined, { signedIn: true });
    expect(error.hint).toBe(`Create a key with the comments:write scope. ${SESSION_SCOPE_HINT}`);
    expect(toApiError(403, body).hint).toBe("Create a key with the comments:write scope.");
  });

  it("403 on a login session creating a key keeps only the API's advice: no new sign-in can create keys", () => {
    const body = JSON.stringify({
      error: {
        code: "forbidden",
        message: "An OAuth sign-in cannot create API keys: a key would outlive the sign-in and survive its revocation.",
        hint: "Create keys from the portal (Settings > Integrations > API keys) or with a personal API key.",
      },
    });
    const error = toApiError(403, body, undefined, { signedIn: true });
    expect(error.hint).toBe("Create keys from the portal (Settings > Integrations > API keys) or with a personal API key.");
    expect(error.hint).not.toContain("login --scope");
  });

  it("maps a non-JSON 2xx body to upstream", async () => {
    on("get", "/me", () => new Response("<html>proxy</html>", { status: 200 }));
    const error = await rejection(client().api.call("getMe"));
    expect(error.code).toBe("upstream");
    expect(error.hint).toContain("/v1");
  });

  it("returns {} for an empty 2xx body", async () => {
    on("delete", "/replies/:reply", () => new Response(null, { status: 204 }));
    await expect(client().api.call("deleteReply", { path: { reply: "rpl_a.b" } })).resolves.toEqual({});
  });
});

describe("logging", () => {
  it("never writes the key to stderr, even at debug level and on errors", async () => {
    const writes: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
      writes.push(String(chunk));
      return true;
    });
    const logger = createLogger({ level: "debug", secrets: [TEST_KEY] });
    on("get", "/me", ok({ ok: true }));
    on("get", "/comments", () => new Response("", { status: 401 }));
    const { api } = client({ logger });
    await api.call("getMe");
    await rejection(api.call("listComments", { query: { query: "secret comment text" } }));
    logger.info(`oops ${TEST_KEY} and Bearer ${TEST_KEY} and sf_at_abc123`);

    const all = writes.join("");
    expect(writes.length).toBeGreaterThan(0);
    expect(all).toContain('"operationId":"getMe"');
    expect(all).toContain('"status":401');
    expect(all).not.toContain(TEST_KEY);
    expect(all).not.toContain("sf_at_abc123");
    expect(all).not.toContain("secret comment text");
    expect(all).not.toContain("/comments?");
  });

  it("redacts tokens and bearer values", () => {
    expect(redact("key sf_pat_abc.DEF-123 ok")).toBe("key sf_[redacted] ok");
    expect(redact("Authorization: Bearer abc.def")).toBe("Authorization: Bearer [redacted]");
    expect(redact("custom-secret-value here", ["custom-secret-value"])).toBe("[redacted] here");
  });

  it("asks a secrets function on every line, so a refreshed token is redacted too", () => {
    const lines: string[] = [];
    let held = ["first-secret-token"];
    const logger = createLogger({ level: "info", secrets: () => held, write: (line) => lines.push(line) });
    logger.info("a first-secret-token b");
    held = ["second-secret-token"];
    logger.info("c second-secret-token d");
    expect(lines.join("")).not.toContain("first-secret-token");
    expect(lines.join("")).not.toContain("second-secret-token");
    expect(lines.join("")).toContain("[redacted]");
  });

  it("drops lines below the level and writes nothing when silent", () => {
    const lines: string[] = [];
    const logger = createLogger({ level: "warn", write: (line) => lines.push(line) });
    logger.debug("a");
    logger.info("b");
    logger.warn("c");
    logger.error("d", { n: 1 });
    expect(lines).toEqual(["[superflow-mcp] warn: c\n", '[superflow-mcp] error: d {"n":1}\n']);
    const quiet: string[] = [];
    createLogger({ level: "silent", write: (line) => quiet.push(line) }).error("x");
    expect(quiet).toEqual([]);
  });
});

describe("ApiClient with a token provider (@usesuperflow/mcp login)", () => {
  const meBody = () => new Response(JSON.stringify({ member: { id: "u" } }), { status: 200, headers: { "content-type": "application/json" } });
  const unauthorized = () => new Response(JSON.stringify({ error: { code: "unauthorized", message: "expired" } }), { status: 401, headers: { "content-type": "application/json" } });

  it("sends the provider's token on every request", async () => {
    const { fetch: fn, calls } = scriptedFetch(meBody);
    const provider = { token: vi.fn(async () => "sf_at_live"), refresh: vi.fn(async () => null) };
    const { api } = client({ fetch: fn, tokenProvider: provider });
    await api.call("getMe");
    expect((calls[0]!.init!.headers as Record<string, string>).Authorization).toBe("Bearer sf_at_live");
    expect(provider.refresh).not.toHaveBeenCalled();
  });

  it("refreshes once after a 401 and repeats the call with the new token", async () => {
    const { fetch: fn, calls } = scriptedFetch(unauthorized, meBody);
    const provider = { token: vi.fn(async () => "sf_at_old"), refresh: vi.fn(async () => "sf_at_new") };
    const { api } = client({ fetch: fn, tokenProvider: provider });
    await expect(api.call("getMe")).resolves.toEqual({ member: { id: "u" } });
    expect(calls).toHaveLength(2);
    expect((calls[1]!.init!.headers as Record<string, string>).Authorization).toBe("Bearer sf_at_new");
    expect(provider.refresh).toHaveBeenCalledTimes(1);
  });

  it("reports an ended sign-in with the sign-in message", async () => {
    const once = scriptedFetch(unauthorized);
    const ended = { token: vi.fn(async () => "a"), refresh: vi.fn(async () => null) };
    const error = await rejection(client({ fetch: once.fetch, tokenProvider: ended }).api.call("getMe"));
    expect(error.message).toBe(SESSION_ENDED_MESSAGE);
  });

  it("gives up after one refresh, and when the sign-in cannot be renewed", async () => {
    const twice = scriptedFetch(unauthorized);
    const renewable = { token: vi.fn(async () => "a"), refresh: vi.fn(async () => "b") };
    const first = client({ fetch: twice.fetch, tokenProvider: renewable });
    expect((await rejection(first.api.call("getMe"))).status).toBe(401);
    expect(twice.calls).toHaveLength(2);

    const once = scriptedFetch(unauthorized);
    const ended = { token: vi.fn(async () => "a"), refresh: vi.fn(async () => null) };
    const second = client({ fetch: once.fetch, tokenProvider: ended });
    expect((await rejection(second.api.call("getMe"))).status).toBe(401);
    expect(once.calls).toHaveLength(1);
  });
});
