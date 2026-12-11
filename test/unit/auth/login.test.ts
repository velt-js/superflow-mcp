import { describe, expect, it } from "vitest";
import { browserCommand, buildAuthorizeUrl, login } from "../../../src/auth/login.ts";
import { challengeFor } from "../../../src/auth/pkce.ts";
import { DEFAULT_LOGIN_SCOPES } from "../../../src/auth/scopes.ts";
import type { CredentialStore, StoredSession } from "../../../src/auth/store.ts";
import { AUTH, fakeOAuthServer } from "./fake-oauth.ts";

function memoryStore(failWrite = false): CredentialStore & { saved: StoredSession[] } {
  const saved: StoredSession[] = [];
  return {
    kind: "keychain",
    location: "memory",
    saved,
    read: async () => saved.at(-1) ?? null,
    write: async (s) => {
      if (failWrite) throw new Error("locked");
      saved.push(s);
    },
    clear: async () => void saved.splice(0),
  };
}

/** Plays the browser: follows the consent approval back to the loopback redirect. */
function browser(server: ReturnType<typeof fakeOAuthServer>, mode: "approve" | "deny" | "wrong-state" = "approve") {
  const seen: string[] = [];
  return {
    seen,
    open: (url: string) => {
      seen.push(url);
      const authorize = new URL(url);
      const redirect = new URL(authorize.searchParams.get("redirect_uri")!);
      if (mode === "wrong-state") {
        redirect.searchParams.set("state", "forged");
        redirect.searchParams.set("code", "stolen");
        void fetch(redirect).then(async () => {
          // After the forged hit, the real approval still arrives.
          server.issueCode("code-1");
          const real = new URL(authorize.searchParams.get("redirect_uri")!);
          real.searchParams.set("state", authorize.searchParams.get("state")!);
          real.searchParams.set("code", "code-1");
          await fetch(real);
        });
        return;
      }
      redirect.searchParams.set("state", authorize.searchParams.get("state")!);
      if (mode === "deny") {
        redirect.searchParams.set("error", "access_denied");
      } else {
        server.issueCode("code-1");
        redirect.searchParams.set("code", "code-1");
      }
      void fetch(redirect);
    },
  };
}

const base = { authUrl: AUTH, apiBaseUrl: "https://api.example.test/v1", print: () => undefined, env: {} };

describe("@usesuperflow/mcp login", () => {
  it("signs in through the browser with PKCE and saves the session", async () => {
    const server = fakeOAuthServer();
    const store = memoryStore();
    const tab = browser(server);
    const result = await login({ ...base, store, fetch: server.fetch, open: tab.open, now: () => 0 });

    const authorize = new URL(tab.seen[0]!);
    expect(authorize.origin + authorize.pathname).toBe(`${AUTH}/oauth/authorize`);
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorize.searchParams.get("redirect_uri")).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    // The verifier sent to the token endpoint matches the challenge sent to the browser.
    expect(challengeFor(server.state.lastVerifier!)).toBe(authorize.searchParams.get("code_challenge"));

    expect(result.session).toMatchObject({ clientId: "client-123", accessToken: "sf_at_1", refreshToken: "sf_rt_1", tokenEndpoint: `${AUTH}/oauth/token`, apiBaseUrl: "https://api.example.test/v1" });
    expect(store.saved).toHaveLength(1);
    expect(result.savedTo).toBe("memory");
  });

  it("asks for the default scope list when no scope is given, and for exactly the given one otherwise", async () => {
    const server = fakeOAuthServer();
    const lines: string[] = [];
    const tab = browser(server);
    await login({ ...base, print: (line) => lines.push(line), store: memoryStore(), fetch: server.fetch, open: tab.open });
    expect(new URL(tab.seen[0]!).searchParams.get("scope")).toBe(DEFAULT_LOGIN_SCOPES.join(" "));
    expect(DEFAULT_LOGIN_SCOPES).toContain("comments:write");
    expect(lines.join("\n")).toContain(`Asking for: ${DEFAULT_LOGIN_SCOPES.join(" ")}.`);
    // MCP sign-in is for existing Superflow users: a new person creates the account in the portal.
    expect(lines.join("\n")).toContain("Create your account in the Superflow portal first");
    expect(lines.join("\n").toLowerCase()).not.toContain("sign up");

    const narrow = browser(server);
    await login({ ...base, scope: "comments:read projects:read", store: memoryStore(), fetch: server.fetch, open: narrow.open });
    expect(new URL(narrow.seen[0]!).searchParams.get("scope")).toBe("comments:read projects:read");
  });

  it("refuses PAT-only disallowed OAuth scopes before contacting the auth server (R-02)", async () => {
    const server = fakeOAuthServer();
    for (const bad of ["users:invite", "users:write", "integrations:read", "integrations:write", "comments:read users:invite"]) {
      await expect(login({ ...base, scope: bad, store: memoryStore(), fetch: server.fetch, open: () => undefined })).rejects.toThrow(
        /OAuth sign-in does not allow/,
      );
    }
  });

  it("ignores a callback with the wrong state and finishes on the real one", async () => {
    const server = fakeOAuthServer();
    const store = memoryStore();
    const result = await login({ ...base, store, fetch: server.fetch, open: browser(server, "wrong-state").open });
    expect(result.session.accessToken).toBe("sf_at_1");
  });

  it("stops with a clear message when the person cancels", async () => {
    const server = fakeOAuthServer();
    await expect(login({ ...base, store: memoryStore(), fetch: server.fetch, open: browser(server, "deny").open })).rejects.toThrow("cancelled");
  });

  it("times out when the browser never comes back", async () => {
    const server = fakeOAuthServer();
    await expect(login({ ...base, store: memoryStore(), fetch: server.fetch, open: () => undefined, timeoutMs: 50 })).rejects.toThrow("timed out");
  });

  it("saves to the file when the keyring refuses, and says so", async () => {
    const server = fakeOAuthServer();
    const dir = (await import("node:fs/promises")).mkdtemp((await import("node:path")).join((await import("node:os")).tmpdir(), "sf-login-"));
    const file = (await import("node:path")).join(await dir, "c.json");
    const result = await login({ ...base, env: { SUPERFLOW_CREDENTIALS_FILE: file }, store: memoryStore(true), fetch: server.fetch, open: browser(server).open });
    expect(result.savedTo).toBe(file);
    expect(result.warning).toContain("refused");
  });

  it("builds the authorize URL with every PKCE parameter", () => {
    const url = new URL(buildAuthorizeUrl({
      metadata: { authorizationEndpoint: `${AUTH}/oauth/authorize`, tokenEndpoint: "", registrationEndpoint: "", revocationEndpoint: undefined },
      clientId: "c", redirectUri: "http://127.0.0.1:1/callback", challenge: "ch", state: "st", scope: "comments:read",
    }));
    expect(Object.fromEntries(url.searchParams)).toEqual({ response_type: "code", client_id: "c", redirect_uri: "http://127.0.0.1:1/callback", code_challenge: "ch", code_challenge_method: "S256", state: "st", scope: "comments:read" });
  });

  it("opens the whole URL on every platform: on Windows without cmd, which cuts it at the first &", () => {
    const url = "https://auth.example.test/oauth/authorize?response_type=code&client_id=c&state=s%26t";
    const [command, args] = browserCommand(url, "win32");
    expect(command).toBe("rundll32");
    expect(args).toEqual(["url.dll,FileProtocolHandler", url]);
    expect(command).not.toBe("cmd");
    expect(browserCommand(url, "darwin")).toEqual(["open", [url]]);
    expect(browserCommand(url, "linux")).toEqual(["xdg-open", [url]]);
  });
});
