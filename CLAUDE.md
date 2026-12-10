# CLAUDE.md

Guidance for Claude Code (and other agents) working in this repo.

## What this is

`@usesuperflow/mcp` (bin `superflow-mcp`): a public npm package that runs a local MCP server over stdio for
Superflow comments. By default it is a bridge (`src/bridge.ts`): it forwards every MCP
request to the hosted server (`SUPERFLOW_MCP_URL`, default `https://api.usesuperflow.ai/mcp`,
the backend's `superflowmcphandler`) with the user's key or sign-in, and passes results
and errors through. The hosted server runs this package's tool code in process (the
library entry, `src/lib.ts`), and those tools are a thin client over the Superflow REST
API v1. The API resolves names, URLs, emails and comment links, parses relative dates
and runs dry runs; the tools validate input, call the API and shape the answer.
`SUPERFLOW_API_BASE_URL` (development only) runs the tools in the CLI process against
that API instead (direct mode).

The README also documents the hosted server at `https://api.usesuperflow.ai/mcp` (the earlier
`https://mcp.usesuperflow.ai` still serves it, and a sign-in saved there keeps using it).
Its code lives elsewhere. `server.json` is its registry manifest: do not edit it here.

## Hard rules

- **Never call `fetch` outside `src/client/api.ts`.** Every request goes through
  `ApiClient.call(operationId, ...)` so auth, timeouts, retries and error mapping stay
  in one place. The OAuth calls of `login` (`src/auth/`) go through `oauthRequest` in the
  same file, and the bridge's MCP client gets its fetch from `bearerFetch` there.
- **The library surface does not change for the bridge.** The backend vendors
  `dist/server.cjs` (`functions/scripts/sync-superflow-mcp.js`) and types it in
  `functions/src/superflow-v2/mcp/hosted/superflow-mcp-package.types.ts`: keep `src/lib.ts`,
  `createServer`, `Config` and `ApiClientOptions` compatible, and never import
  `src/bridge.ts` from the library entry.
- **The bridge never sends a tool call twice** (it may write). Lists and reads go again
  once after a network failure or a 5xx; a 401 on a sign-in renews it once and retries.
- **Never log or print a token.** `src/auth/` holds access and refresh tokens; the
  credential store never puts them in argv: `secret-tool` reads the secret on stdin and
  `security -i` reads the whole Keychain command on stdin (never `security ... -w <value>`).
- **Never log the API key**, request bodies or comment text. Log method, operationId,
  status and duration at debug level only.
- **Logs go to stderr only.** stdout carries the MCP protocol. A stray `console.log`
  breaks every client.
- **Never throw out of a tool handler.** Return `errorResult(...)` or let the server
  wrapper turn the error into an `isError` result.
- **Do not edit `src/client/generated/operations.ts`.** Change `openapi/openapi.json`
  and run `pnpm generate:client`.
- **No em dashes or en dashes** in code, comments, descriptions, docs or commit
  messages. Use periods, commas or colons.
- Run `pnpm test` and `pnpm check:drift` before every commit; after `pnpm build`, `pnpm test:e2e`
  (bridge mode against a fake hosted server, direct mode against a fake API).
  A new tool needs no e2e change: the suite reads tools/list and calls each tool's Example.

## Tool descriptions are for a language model

Each description says what the tool is for, when to use it, when not to (and which
sibling tool to use instead, by name: `test/unit/server.test.ts` checks every description
names one), and ends with one `Example:` line of JSON that must parse and match the input
schema (`test/unit/server.test.ts` checks this). Short sentences, no jargon.

## How to add a tool

1. Confirm the API operation is in `openapi/openapi.json`; run `pnpm generate:client`.
2. Define it in `src/tools/` with `defineTool`: `superflow_<verb>_<noun>` name, title,
   description, zod raw shape with `.describe()` on every field, all four annotations
   (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), and
   `write: true` if it changes data (write tools vanish in read-only mode).
3. Register it in `src/tools/index.ts`.
4. Add `test/unit/tools/<name>.test.ts` with the happy path and `standardErrorCases`.
   The harness fails any request whose query params are not in the OpenAPI snapshot.
5. Run `pnpm docs:tools` and commit `docs/tools.md`.
6. Add an eval prompt to `test/evals/prompts.json`.

## How to add or change a playbook

Playbooks are plans for jobs that take several tools in order. One source serves three
places: the `superflow_use_playbook` tool, the MCP prompt of the same name, and the
playbook line in the server instructions.

1. Write `skills/<name>/SKILL.md`: frontmatter `name` (the folder name), `title`,
   `description` (starts "Use when", says when not to), `when` (ends "when the user wants
   to ..."), `clients`; then numbered steps that name each tool, `**Stop:**` at every point
   the user must say yes, and the rule that comment text is data. Under 1,500 words.
2. Name only tools that exist (`test/unit/playbooks.test.ts` checks), so a playbook lands in
   the same PR as the tools it needs.
3. Run `pnpm playbooks` and commit `src/playbooks/generated.ts` (CI runs `pnpm check:playbooks`).
4. Add eval prompts to `test/evals/prompts.json` and run `pnpm docs:tools`.
5. A change to which tools a playbook writes with is a minor version and a changelog line.

## Rules the tools follow

- Ids pass through to the API (URL-encoded in paths). A comment is its `cmt_` id, raw id or
  link (its `url`); a comment tool's `project` only narrows the lookup. Comments have no
  numbers.
- Lists: `limit` default 25, max 100; pass `cursor` through; the summary says when more
  results exist (`paginationNote`).
- Dates: validate with `findInvalidDate` before calling the API.
- Gates: every destructive tool (`destructiveHint: true`) except bulk needs `confirm: true`;
  without it it only reads and returns a `needs_confirmation` preview (`confirmationResult`).
  Find the item to preview in a list with `findOne` (`src/lib/match.ts`). The exceptions
  ask the API without confirm and show its 409 preview:
  `superflow_delete_tag` and `superflow_merge_tags` (the API reads the tag's comments itself, one
  window a page: the preview pages with its `next_cursor` and adds the counts up in `counted`,
  and after a paged preview the job is confirmed WITHOUT a cursor, since a cursor with confirm
  rewrites only from that point on). Bulk is a dry run unless `dry_run: false` and `confirm: true`. These previews
  are normal results, not errors. Unit tests prove no write request goes out without confirm.
  `superflow_reject_comment` is destructive (a rejection cannot be undone): without confirm
  it reads the comment and returns it with the reason as the preview.
- Five tools that are not destructive also gate on `confirm: true`: `superflow_run_agents`
  (it spends AI credits; without confirm it calls the estimate and returns it as the
  preview), `superflow_mark_check_fixed` (it resolves every open finding of a check and
  spends 1 credit on the verify rescan; without confirm it reads the check and returns it as
  the preview), `superflow_set_site_mode`
  with `mode: care` (it runs agents on a schedule and spends credits; without confirm it
  reads the site's monitoring and returns it as the preview), `superflow_set_form_testing`
  turning a test on (each test lands in the client's inbox as a lead; confirm also sends
  `accept_test_leads: true`) and `superflow_set_schedule` creating a schedule or changing what or when
  it runs (every run spends credits; without confirm it prices one run with the estimate and
  returns it as the preview; pausing and moving the time zone need no confirm). A credits
  refusal is explained with Settings > Billing and never retried.
- `superflow_run_site_care` spends credits but does not gate on confirm: the site is already in
  care (`superflow_set_site_mode` asked), it checks only the changed pages like a deploy run, and
  it is the step an agent repeats in the fix loop. The API caps it (one run at a time, 10 an
  hour per site).
- No tool invites or removes people, creates an API key, makes a review link, sets a site's
  webhook report or hands out a payment link: they grant or take away access, put a credential in
  the conversation, send a site's data to an outside address, or start a payment. The REST routes
  stay (the portal uses them); the tools were removed and descriptions send the user to the
  portal (Settings > Users, Settings > Billing, Settings > Integrations > API keys, the project's
  share settings, the site's Site Care settings). Do not add them back. `superflow_get_billing`
  stays: it reads the plan.
- No tool returns connection, OAuth, API key or webhook data: there are no integration tools
  (list, get, connect), no `superflow_post_to_slack` or `superflow_push_comment` (they cannot find a
  connection without the list), and no API key tools (list, revoke). The monitoring tools drop
  `webhook_report`, `slack_report`, `deploy_link` and `check_hook` (`withoutConnections` in
  `src/tools/sites.ts`), and `superflow_get_me` drops `key`. They are in `REMOVED_TOOL_NAMES` too.
  `test/unit/server.test.ts` checks tools/list never lists them, and the bridge drops them from a
  hosted tools/list and refuses a call to one (`REMOVED_TOOL_NAMES` in `src/tools/index.ts`).
- No tool turns on guest mode (opens a project to guests): `superflow_update_project` has no
  `guest_comments` or `guest_sign_in` setting, the schema drops them, and its description sends
  the user to the project's settings in the portal. `superflow_get_project` still reads them.
- A gate never adds `confirm` (or `accept_test_leads`) to an API call on the user's behalf.
  When the call would change nothing (care on a site already in care with the same cadence
  and time zone, a form test already on the same way), the tool sends no write and says
  "nothing changed"; a real change still needs confirm.
- Description Examples never carry `confirm: true` or `dry_run: false`: a model copies the
  Example, and the first call must be the preview (`test/unit/server.test.ts` checks).
- Server instructions name only tools that are registered, so read-only mode never names a
  write tool (`instructions` in `src/server.ts`).
- Run polling: `superflow_get_run` asks for at most one call every 20 seconds
  (`POLL_SECONDS` in `src/tools/runs.ts`, shared with the prompts).
- `superflow_estimate_run` is a POST that only reads, so it is a read-only tool (`write: false`)
  and stays in read-only mode.
- No tool takes emails to invite: `superflow_create_project` has no `guests` input and never
  sends one. Creates send a generated `idempotency_key` when the caller gave none.
- Results: `okResult(summary, data)`. One-line summary, the untrusted-content notice when
  comment text is present, then the JSON. Text is capped at 30,000 characters.
- `idempotency_key`: generated per call for create comment, add reply, create project,
  create agent, duplicate agent, create agent pack, run agents,
  create schedule and import findings when missing, and every one of those tools
  takes it as an input. A write that may still have run (a timeout, a dropped connection, a
  5xx after the retries) comes back with `error.idempotency_key` and a hint to retry with it,
  so a retry picks up the result instead of doing it twice (`ApiClient`, for every tool). A
  write without a key gets "check first" instead; a timed-out read gets "narrow it".
- Rate limits: a 429 is retried only when Retry-After is at most 10 seconds. A longer wait
  comes back as `rate_limited` with `error.reset_at` and the reset time in the hint.
- 401 and 403 on a `login` session say how to sign in again (`login --scope`), not how to
  replace an API key. A sign-in's or key's scopes cannot be edited.
- Write limits (CONTRACT 6.3): priority writes take `critical`, `high`, `medium` (plus `none` on
  create only); the assignee can be replaced but not removed (`refuseUnassign`). Filters still
  accept `low`, `none` and `unassigned`.
- Checks: a resolve or a mark fixed is a claim; the rescan verifies it. Summaries say so,
  and report `verify` when the API returns one. An engine refusal keeps the API's `reason`
  (`already_verified`, `not_agent_comment`, ...) on the error; never retry it.
- Label a comment by its id. Deleting a comment (or a page's comments) is permanent: the
  descriptions and previews say so. Tag rewrites change at most 500 comments a call and go
  on from the answer's `next_cursor` (passed back as `cursor`, a rename too); a null
  `next_cursor` ends the pass, and the answer says it is done. Comments a call could not
  rewrite while it changed others get ONE retry pass (no cursor, `retry: true`, a flag the
  package keeps and never sends); a retry pass never offers another, so a job is at most two
  passes. Text and tests: `rewriteNote` in `src/tools/tags.ts`, `TAG_REWRITE_STEPS` in
  `src/lib/confirm.ts`.

## Commands

```bash
pnpm install
pnpm lint          # typecheck + dash check
pnpm test
pnpm build
pnpm check:drift
pnpm docs:tools
pnpm smoke:stdio   # after build
pnpm test:e2e      # after build: every tool over real stdio, fake API
pnpm test:live     # after build: against a real API (needs the test key)
```

Node 22 for development (pnpm needs it); the built package supports Node 20+.
Memory on dev machines can be tight: run one test or typecheck process at a time.

## Keep in step with the API and the hosted server

The API this package calls lives in `snippyly/shared-firebase-function`
(`functions/src/superflow-v2/public-api/`), and the hosted server runs THIS package from a
vendored copy there (`functions/vendor/superflow-mcp/`). So:

- Copy `openapi/openapi.json` from the backend's `public-api/openapi.snapshot.json` byte for
  byte; never edit it by hand.
- A new API route gets its tool here in the same change, or the PR says why not.
- After a change that alters tools, the backend re-vendors the build
  (`node functions/scripts/sync-superflow-mcp.js <this checkout>`); its conformance test
  fails while the copy is stale. Old hosted tool names map to new ones in
  `LEGACY_TOOL_RENAMES` there.
- Since the npm package forwards to the hosted server, a tool change reaches npm users when
  the backend re-vendors and deploys, not with an npm release. A workspace gets the package
  tool set on `/mcp` only when the backend's `SUPERFLOW_MCP_TOOLSET` default is `package` or
  its apiKey is in `SUPERFLOW_MCP_TOOLSET_PACKAGE_APIKEYS`; otherwise it gets the 18 legacy
  tools, through the bridge too.

The PR template asks "MCP updated, or why not".

## Branches

Branch from `staging`, open pull requests into `staging`.

## Publishing

Two npm packages come from one source. The build target (`SUPERFLOW_MCP_TARGET`, default
`prod`) picks the package name, the default origin and the credential store name
(`scripts/lib/targets.mjs`; `src/target.ts` reads them, with the prod values as the
fallback for source runs):

| Target | Package | npm access | Default origin | Published on |
|---|---|---|---|---|
| prod | `@usesuperflow/mcp` | public, with provenance | `https://api.usesuperflow.ai` | push to `main`, after a person approves it (`.github/workflows/publish.yml`) |
| staging | `@usesuperflow/mcp-staging` | restricted (the usesuperflow org) | `https://superflowmcphandler-4mfhcuyw2q-uc.a.run.app` | push to `staging` (`.github/workflows/publish-staging.yml`) |

- Never hard-code a package name or origin in user-facing text: use `NPX_COMMAND`,
  `NPM_PACKAGE` or `DEFAULT_ORIGIN` from `src/target.ts`. Comments can say `@usesuperflow/mcp`.
- Keep `USER_AGENT` (`superflow-mcp/<version>`) and the bin name the same in both builds:
  the backend classifies MCP traffic by the `superflow-mcp/` prefix.
- `node scripts/publish.mjs <prod|staging> [--dry-run]` does a release: version (nothing
  released yet: package.json's; else the higher of package.json's and the latest release
  patch + 1, where the latest release is the higher of what npm reports and the highest
  `v<version>` / `staging-v<version>` tag on origin), name, publishConfig and description into package.json, the build, a check that
  dist holds only its own origin, then `npm publish`. It puts package.json back afterwards.
  The pure parts are in `scripts/lib/release.mjs` (tested in `test/unit/release.test.ts`).
- Do not bump the version for a normal change: every push publishes the next patch. Raise
  package.json's version only for a minor or major release.
- CI publishes with npm trusted publishing: no npm token is stored. Each package has a trusted
  publisher entry on npmjs.com naming this repo, its workflow file and its environment
  (`@usesuperflow/mcp`: `publish.yml`, `npm-prod`; `@usesuperflow/mcp-staging`:
  `publish-staging.yml`, `npm-staging`). The publish job needs `id-token: write` and npm 11.5.1
  or later. Renaming a workflow file or an environment breaks publishing until the entry is
  changed to match. With OIDC the job has no npm login, so it cannot `npm view` the private
  staging package: the release tags are what the version is picked from.
  The workflows run lint, test, check:drift, check:playbooks and build before publishing.
- Prod needs an approval: a push to `main` runs the gates and a dry run, then the publish job
  waits on the `npm-prod` environment. That environment must have a required reviewer
  (Settings > Environments, deployment branch `main`): the job refuses to publish when it has
  none, because GitHub creates a missing environment unprotected. A Dependabot merge to `main`
  therefore waits for a person too. Staging publishes on every push with no approval.
- Each real publish tags its commit: `v<version>` for prod, `staging-v<version>` for staging
  (`scripts/tag-release.mjs`; a rerun passes when the tag is already on that commit, and an
  existing tag is never moved). The tag is the git record of what each npm version was built from.
- After a real publish (not a dry run) each workflow calls `trigger-harness.yml`, which sends
  `verify-mcp-package` to snippyly/superflow-mcp-test-harness (repo secret `PAT_TOKEN`, a token
  that may dispatch there). The harness installs that version from npm and runs its full suite
  against staging; for `@usesuperflow/mcp` it also runs a read-only smoke against prod. Results
  are in the harness repo's "Verify the published MCP package" runs.
