// API key tools: list and revoke the caller's own keys (GET/DELETE /api-keys). Keys are created in
// the Superflow portal (Settings > Integrations > API keys), never by a tool: a token must not land
// in a conversation.
import { z } from "zod";
import { SuperflowApiError } from "../client/api.ts";
import type { ApiKey, ListEnvelope, RevokedApiKey } from "../client/types.ts";
import { CONFIRM_REVOKE_API_KEY_MESSAGE, isConfirmed } from "../lib/confirm.ts";
import { confirmationResult, errorResult, okResult, plural } from "../lib/format.ts";
import { NPX_COMMAND } from "../target.ts";
import { READ_HINTS, defineTool, hints } from "./define.ts";
import { asData } from "./helpers.ts";
import { confirmSchema } from "./schemas.ts";

function describeKey(key: ApiKey): string {
  const name = key.kind === "oauth" ? `${key.client_name ?? "an app"} sign-in` : `"${key.label}"`;
  return `${key.id} ${name}${key.current ? " (this key)" : ""}${key.expires_at ? `, expires ${key.expires_at.slice(0, 10)}` : ""}`;
}

export const listApiKeys = defineTool({
  name: "superflow_list_api_keys",
  title: "List API keys",
  description: [
    `List your own API keys and app sign-ins (Claude, Cursor, ${NPX_COMMAND} login) in this workspace: label, scopes, last use, expiry. Tokens are never shown.`,
    "Use it to find a key id before revoking it with superflow_revoke_api_key, or to check what has access. Other people's keys are not listed. For the scopes of the key in use now, use superflow_get_me.",
    "Example: {}",
  ].join("\n"),
  inputSchema: {},
  annotations: READ_HINTS,
  write: false,
  async run(_args, { api }) {
    const list = await api.call<ListEnvelope<ApiKey>>("listApiKeys");
    const items = list.items ?? [];
    const shown = items.slice(0, 5).map(describeKey).join("; ");
    return okResult(`${plural(items.length, "key")}${shown ? `: ${shown}${items.length > 5 ? "; ..." : ""}` : ""}.`, asData(list));
  },
});

export const revokeApiKey = defineTool({
  name: "superflow_revoke_api_key",
  title: "Revoke an API key",
  description: [
    "Revoke one of your API keys or app sign-ins. Anything using it stops working at once. Revoking the key this session uses ends the session.",
    "Without confirm: true nothing is revoked: you get the key as a preview. Call again with confirm: true only after the user says yes.",
    "Get key ids from superflow_list_api_keys.",
    'Example: {"key": "key_3f2a9c"}',
  ].join("\n"),
  inputSchema: {
    key: z.string().min(1).describe("Key id (key_...), from superflow_list_api_keys."),
    confirm: confirmSchema("revoke the key"),
  },
  annotations: hints(false, true, true, false),
  write: true,
  async run(args, { api }) {
    const ref = args.key.trim();
    if (isConfirmed(args.confirm)) {
      const result = await api.call<RevokedApiKey>("revokeApiKey", { path: { key: ref } });
      return okResult(
        result.current ? `Revoked ${result.id}, the key this session uses. The next call will be refused.` : `Revoked ${result.id}. It no longer works.`,
        asData(result),
      );
    }
    const list = await api.call<ListEnvelope<ApiKey>>("listApiKeys");
    const key = (list.items ?? []).find((item) => item.id === ref || item.id === `key_${ref}`);
    if (!key) {
      return errorResult(
        new SuperflowApiError({ status: 404, code: "not_found", message: `No active key ${ref} of yours.`, hint: "List your keys with superflow_list_api_keys." }),
      );
    }
    return confirmationResult(`${describeKey(key)} would be revoked. Nothing was revoked. Ask the user to confirm.`, {
      preview: key,
      message: CONFIRM_REVOKE_API_KEY_MESSAGE,
    });
  },
});

export const apiKeyTools = [listApiKeys, revokeApiKey];
