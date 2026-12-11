// The scopes `@usesuperflow/mcp login` asks for. Without an explicit list the consent screen
// falls back to its own read-heavy default (no comments:write), and a sign-in's scopes cannot
// be widened later, so login always names the scopes this package's tools need.

/** Every scope the Superflow API knows, in the order the backend lists them. */
export const ALL_SCOPES = [
  "workspace:read",
  "workspace:write",
  "projects:read",
  "projects:write",
  "agents:read",
  "agents:run",
  "agents:write",
  "analytics:read",
  "comments:read",
  "comments:write",
  "users:read",
  "users:invite",
  "users:write",
  "integrations:read",
  "integrations:write",
  "ingest",
] as const;

export type Scope = (typeof ALL_SCOPES)[number];

/**
 * Scopes never granted to OAuth 2.1 browser sign-ins (R-02): they cover inviting/removing people
 * and third-party integration connections, and stay limited to portal-minted API keys on the REST API.
 */
export const OAUTH_DISALLOWED_SCOPES: readonly Scope[] = [
  "users:invite",
  "users:write",
  "integrations:read",
  "integrations:write",
];

/** Scopes permitted on OAuth 2.1 browser sign-ins (`@usesuperflow/mcp login`). */
export const OAUTH_ALLOWED_SCOPES: readonly Scope[] = ALL_SCOPES.filter((scope) => !OAUTH_DISALLOWED_SCOPES.includes(scope));

/**
 * OAuth-allowed scopes left out of the default login list: ask for them by name with `--scope`.
 * - workspace:write renames the workspace and changes notification settings.
 * - users:read is reserved: no API route needs it.
 */
export const OPT_IN_SCOPES: readonly Scope[] = ["workspace:write", "users:read"];

/** What `@usesuperflow/mcp login` asks for without `--scope`. */
export const DEFAULT_LOGIN_SCOPES: readonly Scope[] = OAUTH_ALLOWED_SCOPES.filter((scope) => !OPT_IN_SCOPES.includes(scope));

/**
 * Turns a `--scope` value into the space-separated list OAuth sends. Spaces and commas both
 * separate; repeats are dropped. `disallowed` lists REST-only scopes OAuth sign-in refuses (they
 * are stripped from `scope`). `unknown` lists names the API does not know (a typo): the consent
 * screen ignores them.
 */
export function normalizeScopes(raw: string): { scope: string; unknown: string[]; disallowed: string[] } {
  const names = [...new Set(raw.split(/[\s,]+/).filter(Boolean))];
  const known = new Set<string>(ALL_SCOPES);
  const blocked = new Set<string>(OAUTH_DISALLOWED_SCOPES);
  const disallowed = names.filter((name) => blocked.has(name));
  const unknown = names.filter((name) => !known.has(name));
  const kept = names.filter((name) => !blocked.has(name));
  return { scope: kept.join(" "), unknown, disallowed };
}
