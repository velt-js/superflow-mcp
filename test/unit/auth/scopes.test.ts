import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loginHelp } from "../../../src/auth/login.ts";
import {
  ALL_SCOPES,
  DEFAULT_LOGIN_SCOPES,
  OAUTH_ALLOWED_SCOPES,
  OAUTH_DISALLOWED_SCOPES,
  OPT_IN_SCOPES,
  normalizeScopes,
} from "../../../src/auth/scopes.ts";

const openapi = JSON.parse(readFileSync(new URL("../../../openapi/openapi.json", import.meta.url), "utf8")) as {
  paths: Record<string, Record<string, { operationId?: string; "x-required-scope"?: string | null }>>;
};
const required = new Set(
  Object.values(openapi.paths)
    .flatMap((methods) => Object.values(methods))
    .map((operation) => operation?.["x-required-scope"])
    .filter((scope): scope is string => typeof scope === "string"),
);

describe("login scopes", () => {
  it("knows the API's 16 scopes and partitions them into default OAuth, opt-in OAuth, and PAT-only disallowed scopes (R-02)", () => {
    expect(ALL_SCOPES).toHaveLength(16);
    expect(OAUTH_ALLOWED_SCOPES).toHaveLength(12);
    expect([...OAUTH_DISALLOWED_SCOPES].sort()).toEqual(["integrations:read", "integrations:write", "users:invite", "users:write"]);
    expect([...DEFAULT_LOGIN_SCOPES, ...OPT_IN_SCOPES].sort()).toEqual([...OAUTH_ALLOWED_SCOPES].sort());
    expect([...OAUTH_ALLOWED_SCOPES, ...OAUTH_DISALLOWED_SCOPES].sort()).toEqual([...ALL_SCOPES].sort());
    expect(DEFAULT_LOGIN_SCOPES.filter((scope) => OPT_IN_SCOPES.includes(scope))).toEqual([]);
  });

  it("covers every scope an API operation requires, so a tool's scope is never an unknown name", () => {
    for (const scope of required) expect(ALL_SCOPES, scope).toContain(scope);
  });

  it("asks for comment writes and MCP scopes, never invites, removals or integrations over OAuth (R-02)", () => {
    for (const scope of ["comments:read", "comments:write", "projects:write", "agents:run", "ingest"]) {
      expect(DEFAULT_LOGIN_SCOPES, scope).toContain(scope);
    }
    for (const blocked of OAUTH_DISALLOWED_SCOPES) {
      expect(DEFAULT_LOGIN_SCOPES, blocked).not.toContain(blocked);
      expect(OPT_IN_SCOPES, blocked).not.toContain(blocked);
    }
    expect([...OPT_IN_SCOPES].sort()).toEqual(["users:read", "workspace:write"]);
    // Every default scope backs at least one operation: none is asked for without a use.
    for (const scope of DEFAULT_LOGIN_SCOPES) expect(required.has(scope), scope).toBe(true);
  });

  it("normalizes --scope: spaces or commas, repeats dropped, unknown and disallowed scopes reported (R-02)", () => {
    expect(normalizeScopes(" comments:read,comments:write  comments:read ")).toEqual({
      scope: "comments:read comments:write",
      unknown: [],
      disallowed: [],
    });
    expect(normalizeScopes("comments:raed projects:read")).toEqual({
      scope: "comments:raed projects:read",
      unknown: ["comments:raed"],
      disallowed: [],
    });
    expect(normalizeScopes("comments:read users:invite integrations:write")).toEqual({
      scope: "comments:read",
      unknown: [],
      disallowed: ["users:invite", "integrations:write"],
    });
    expect(normalizeScopes(" , ")).toEqual({ scope: "", unknown: [], disallowed: [] });
  });

  it("login --help explains --scope and lists default, opt-in, and PAT-only scopes without suggesting users:invite", () => {
    const help = loginHelp();
    expect(help).toContain("--scope");
    expect(help).toContain(`Default: ${DEFAULT_LOGIN_SCOPES.join(" ")}`);
    for (const scope of OPT_IN_SCOPES) expect(help).toContain(scope);
    expect(help).toContain(`Not available with browser sign-in (API keys only): ${OAUTH_DISALLOWED_SCOPES.join(" ")}`);
    expect(help).toContain("Example:");
    expect(help.split("Example:")[1]).toContain("workspace:write");
    expect(help.split("Example:")[1]).not.toContain("users:invite");
    expect(help).toContain("cannot be changed later");
    expect(help).toContain("Create your account in the Superflow portal first.");
    expect(help.toLowerCase()).not.toContain("sign up");
  });
});
