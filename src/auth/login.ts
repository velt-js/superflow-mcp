// `npx -y @usesuperflow/mcp login`: sign in with the browser instead of pasting an API key.
// OAuth 2.1 authorization code + PKCE on a loopback redirect (RFC 8252): a one-shot HTTP
// server on 127.0.0.1 receives the code, then the tokens are saved to the credential
// store. The same consent screen as the hosted connector. It is for existing Superflow users: a
// new person creates their account in the Superflow portal first.
import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { NPX_COMMAND } from "../target.ts";
import { AuthError, DEFAULT_AUTH_URL, discover, exchangeCode, registerClient, type AuthServerMetadata } from "./oauth.ts";
import { challengeFor, createState, createVerifier } from "./pkce.ts";
import { DEFAULT_LOGIN_SCOPES, OAUTH_DISALLOWED_SCOPES, OPT_IN_SCOPES, normalizeScopes } from "./scopes.ts";
import { fileStore, defaultCredentialsFile, type CredentialStore, type StoredSession } from "./store.ts";

export const LOGIN_TIMEOUT_MS = 5 * 60_000;
const CALLBACK_PATH = "/callback";

const PAGE = (title: string, body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head>` +
  `<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;line-height:1.5">` +
  `<h1 style="font-size:1.25rem">${title}</h1><p>${body}</p></body></html>`;

/**
 * The program and arguments that open a URL in the default browser. Windows does not go
 * through `cmd /c start`: cmd reads `&` as "run another command", which cut the sign-in URL
 * at its first query parameter. rundll32 hands the URL to the default browser as it is.
 */
export function browserCommand(url: string, platform: NodeJS.Platform = process.platform): [string, string[]] {
  if (platform === "darwin") return ["open", [url]];
  if (platform === "win32") return ["rundll32", ["url.dll,FileProtocolHandler", url]];
  return ["xdg-open", [url]];
}

/** Opens a URL in the default browser. Best effort: the URL is printed too. */
export function openInBrowser(url: string, platform: NodeJS.Platform = process.platform): void {
  try {
    const [command, args] = browserCommand(url, platform);
    const child = spawn(command, args, { stdio: "ignore", detached: true });
    child.on("error", () => undefined);
    child.unref();
  } catch {
    // The printed URL is the fallback.
  }
}

interface CallbackResult {
  code: string;
}

/** Starts the loopback server and resolves its redirect URI and a promise for the code. */
async function startCallbackServer(params: { state: string; timeoutMs: number }): Promise<{
  redirectUri: string;
  code: Promise<CallbackResult>;
  close: () => void;
}> {
  let settle: { resolve: (value: CallbackResult) => void; reject: (error: Error) => void } | undefined;
  const code = new Promise<CallbackResult>((resolve, reject) => {
    settle = { resolve, reject };
  });
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== CALLBACK_PATH) {
      res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
      return;
    }
    const send = (status: number, title: string, body: string) => {
      res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(PAGE(title, body));
    };
    if (url.searchParams.get("state") !== params.state) {
      // Not our request (or a forged one): refuse it and keep waiting for the real one.
      send(400, "This sign-in link is not valid", "Go back to the terminal and run the login command again.");
      return;
    }
    const error = url.searchParams.get("error");
    if (error) {
      send(200, "Sign-in cancelled", "Nothing was connected. You can close this tab.");
      settle?.reject(new AuthError(error === "access_denied" ? "The sign-in was cancelled in the browser." : `The sign-in failed in the browser (${error}).`, error));
      return;
    }
    const received = url.searchParams.get("code");
    if (!received) {
      send(400, "This sign-in link is not valid", "Go back to the terminal and run the login command again.");
      return;
    }
    send(200, "Superflow is connected", "You can close this tab and go back to the terminal.");
    settle?.resolve({ code: received });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const timer = setTimeout(() => settle?.reject(new AuthError("The sign-in timed out after 5 minutes. Run the login command again.")), params.timeoutMs);
  const port = (server.address() as AddressInfo).port;
  return {
    redirectUri: `http://127.0.0.1:${port}${CALLBACK_PATH}`,
    code,
    close: () => {
      clearTimeout(timer);
      server.close();
      server.closeAllConnections?.();
    },
  };
}

export function buildAuthorizeUrl(params: {
  metadata: AuthServerMetadata;
  clientId: string;
  redirectUri: string;
  challenge: string;
  state: string;
  scope?: string;
}): string {
  const url = new URL(params.metadata.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("code_challenge", params.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", params.state);
  if (params.scope) url.searchParams.set("scope", params.scope);
  return url.toString();
}

export interface LoginOptions {
  authUrl: string;
  apiBaseUrl: string;
  store: CredentialStore;
  /**
   * Space-separated scopes. Default: DEFAULT_LOGIN_SCOPES. Always sent: without a scope the
   * consent screen grants its own narrower default, which a sign-in cannot widen later.
   */
  scope?: string;
  /** Prints a line for the person (stderr). */
  print: (line: string) => void;
  open?: (url: string) => void;
  fetch?: typeof fetch;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
}

/** Runs the whole sign-in and saves it. Resolves with the session and where it was saved. */
export async function login(options: LoginOptions): Promise<{ session: StoredSession; savedTo: string; warning?: string }> {
  let scope = DEFAULT_LOGIN_SCOPES.join(" ");
  if (options.scope !== undefined && options.scope.trim() !== "") {
    const normalized = normalizeScopes(options.scope);
    if (normalized.disallowed.length > 0) {
      throw new AuthError(
        `OAuth sign-in does not allow ${normalized.disallowed.join(", ")} (REST API keys only). Run ${NPX_COMMAND} login --help to see the allowed scopes.`,
        "invalid_scope",
      );
    }
    if (!normalized.scope) {
      throw new AuthError(`No valid scopes requested. Run ${NPX_COMMAND} login --help to see them.`, "invalid_scope");
    }
    scope = normalized.scope;
  }
  const fetchOption = options.fetch ? { fetch: options.fetch } : {};
  const metadata = await discover({ authUrl: options.authUrl, ...fetchOption });
  const verifier = createVerifier();
  const state = createState();
  const callback = await startCallbackServer({ state, timeoutMs: options.timeoutMs ?? LOGIN_TIMEOUT_MS });
  try {
    const clientId = await registerClient({ metadata, redirectUri: callback.redirectUri, ...fetchOption });
    const url = buildAuthorizeUrl({ metadata, clientId, redirectUri: callback.redirectUri, challenge: challengeFor(verifier), state, scope });
    options.print("Opening Superflow in your browser to sign in with your Superflow account. New to Superflow? Create your account in the Superflow portal first, then run login again.");
    options.print(`Asking for: ${scope}. Untick any on the consent screen, or choose them with --scope.`);
    options.print(`If the browser does not open, visit:\n${url}`);
    (options.open ?? openInBrowser)(url);
    const { code } = await callback.code;
    const tokens = await exchangeCode({ metadata, code, verifier, clientId, redirectUri: callback.redirectUri, ...fetchOption, now: options.now ? options.now() : Date.now() });
    const session: StoredSession = {
      version: 1,
      authUrl: options.authUrl.replace(/\/+$/, ""),
      apiBaseUrl: options.apiBaseUrl,
      clientId,
      tokenEndpoint: metadata.tokenEndpoint,
      revocationEndpoint: metadata.revocationEndpoint,
      ...tokens,
    };
    try {
      const preferred = options.store.location;
      await options.store.write(session);
      // A keyring store from chooseCredentialStore falls back to the file on its own: say so.
      const savedTo = options.store.location;
      return savedTo === preferred ? { session, savedTo } : { session, savedTo, warning: `${preferred} refused the sign-in, so it is saved in ${savedTo}, readable only by you.` };
    } catch {
      // A keyring that refuses (locked, no session bus) must not lose a finished sign-in.
      const fallback = fileStore(defaultCredentialsFile(options.env ?? process.env));
      await fallback.write(session);
      return { session, savedTo: fallback.location, warning: `${options.store.location} refused the sign-in, so it is saved in ${fallback.location}, readable only by you.` };
    }
  } finally {
    callback.close();
  }
}

/** `npx -y @usesuperflow/mcp login --help`. */
export function loginHelp(): string {
  return `Usage: ${NPX_COMMAND} login [--scope "<scopes>"] [--auth-url <url>] [--api-url <url>]

Sign in with your Superflow account in the browser and save the sign-in for the MCP server.
New to Superflow? Create your account in the Superflow portal first.

  --scope     The scopes to ask for, separated by spaces or commas. It replaces the default
              list, so name every scope you want. A sign-in's scopes cannot be changed later:
              run login again to change them.
              Default: ${DEFAULT_LOGIN_SCOPES.join(" ")}
              Not in the default (ask for them by name): ${OPT_IN_SCOPES.join(" ")}
              Not available with browser sign-in (API keys only): ${OAUTH_DISALLOWED_SCOPES.join(" ")}
  --auth-url  The sign-in server. Default SUPERFLOW_AUTH_URL, else ${DEFAULT_AUTH_URL}
  --api-url   The API the sign-in is for. Default SUPERFLOW_API_BASE_URL, else the Superflow API.

Example: ${NPX_COMMAND} login --scope "${[...DEFAULT_LOGIN_SCOPES, "workspace:write"].join(" ")}"
`;
}
