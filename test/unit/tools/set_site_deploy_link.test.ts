import { describe, expect, it } from "vitest";
import { CONFIRM_DEPLOY_LINK_MESSAGE } from "../../../src/lib/confirm.ts";
import { connect, data, errorOf, ok, on, recorded, standardErrorCases, summaryOf, useMsw, writes } from "../../helpers/harness.ts";

useMsw();

const TOOL = "superflow_set_site_deploy_link";
const PROJECT = { id: "prj_1a2b", name: "Acme Dental" };
const CARE = {
  project: PROJECT, mode: "care", monitored: true, cadence: "weekly", timezone: "America/Chicago", agents: ["broken-links"], active_run: null,
  last_run_at: null, last_run_status: null, score: null, version_history: { enabled: false, frequency: null, hour: null, timezone: null },
  webhook_report: null, slack_report: null, deploy_link: null, check_hook: { on: false, created_at: null, last_used_at: null },
};
const LINKED = { ...CARE, deploy_link: { provider: "github", project: "acme/dental-site" } };
const GITHUB = { id: "int_4242", type: "github", name: "acme-org", detail: null, status: "connected", connected_at: null };
const VERCEL = { id: "int_icfg_1", type: "vercel", name: "Vercel", detail: null, status: "connected", connected_at: null };
const SLACK = { id: "int_slack-1", type: "slack", name: "Slack QA", detail: "#qa", status: "connected", connected_at: null };
const LINK_ARGS = { project: "Acme Dental", integration: "int_4242", target: "acme/dental-site" };

describe(TOOL, () => {
  it("without confirm only reads, and returns the site and the connection as a preview", async () => {
    on("get", "/integrations/:integration", ok(GITHUB));
    on("get", "/projects/:project/monitoring", ok(CARE));
    const h = await connect();
    const result = await h.call(TOOL, LINK_ARGS);
    expect(data(result)).toEqual({ needs_confirmation: true, preview: CARE, integration: GITHUB, target: "acme/dental-site", message: CONFIRM_DEPLOY_LINK_MESSAGE });
    expect(summaryOf(result)).toContain(
      "Linking the GitHub repository acme/dental-site through acme-org (int_4242) starts a Site Care check on each production deploy, and each check spends AI credits. Nothing was changed.",
    );
    expect(writes()).toEqual([]);
  });

  it("with confirm sends the link through the connection id, and no confirm to the API", async () => {
    on("get", "/integrations/:integration", ok(GITHUB));
    on("patch", "/projects/:project/monitoring", ok(LINKED));
    const h = await connect();
    const result = await h.call(TOOL, { ...LINK_ARGS, integration: "acme-org", confirm: true });
    expect(recorded.map((r) => [r.method, r.operationId, r.body])).toEqual([
      ["GET", "getIntegration", undefined],
      ["PATCH", "updateSiteMonitoring", { deploy_link: { integration: "int_4242", target: "acme/dental-site" } }],
    ]);
    expect(summaryOf(result)).toBe(
      "Deploys of the GitHub repository acme/dental-site now start a Site Care check of Acme Dental. After the next deploy, read the run with superflow_get_site_care_run.",
    );
  });

  it("links a Vercel project by name", async () => {
    on("get", "/integrations/:integration", ok(VERCEL));
    on("patch", "/projects/:project/monitoring", ok({ ...CARE, deploy_link: { provider: "vercel", project: "dental-web" } }));
    const h = await connect();
    const result = await h.call(TOOL, { project: "Acme Dental", integration: "vercel", target: "dental-web", confirm: true });
    expect(recorded.filter((r) => r.method !== "GET").map((r) => r.body)).toEqual([{ deploy_link: { integration: "int_icfg_1", target: "dental-web" } }]);
    expect(summaryOf(result)).toContain("Deploys of the Vercel project dental-web now start a Site Care check");
  });

  it("integration null removes the link with no confirm", async () => {
    on("patch", "/projects/:project/monitoring", ok(CARE));
    const h = await connect();
    const result = await h.call(TOOL, { project: "Acme Dental", integration: null });
    expect(recorded.filter((r) => r.method !== "GET").map((r) => r.body)).toEqual([{ deploy_link: null }]);
    expect(summaryOf(result)).toBe("Deploy link of Acme Dental removed: deploys no longer start a check.");
  });

  it("a site in watch is refused in the preview, and nothing is written", async () => {
    on("get", "/integrations/:integration", ok(GITHUB));
    on("get", "/projects/:project/monitoring", ok({ ...CARE, mode: "watch" }));
    const h = await connect();
    const error = errorOf(await h.call(TOOL, LINK_ARGS));
    expect(error.code).toBe("invalid");
    expect(error.hint).toContain("superflow_set_site_mode");
    expect(writes()).toEqual([]);
  });

  it("refuses a connection that is not GitHub or Vercel, even with confirm", async () => {
    on("get", "/integrations/:integration", ok(SLACK));
    const h = await connect();
    const error = errorOf(await h.call(TOOL, { ...LINK_ARGS, integration: "Slack QA", confirm: true }));
    expect(error.code).toBe("invalid");
    expect(error.message).toContain("is a slack connection");
    expect(writes()).toEqual([]);
  });

  it("refuses a GitHub target that is not owner/repo, and a missing or stray target, before any write", async () => {
    on("get", "/integrations/:integration", ok(GITHUB));
    const h = await connect();
    expect(errorOf(await h.call(TOOL, { ...LINK_ARGS, target: "dental-site", confirm: true })).code).toBe("invalid");
    expect(errorOf(await h.call(TOOL, { project: "Acme Dental", integration: "int_4242" })).code).toBe("invalid");
    expect(errorOf(await h.call(TOOL, { project: "Acme Dental", integration: null, target: "acme/x" })).code).toBe("invalid");
    expect(writes()).toEqual([]);
  });

  it("is a write tool, so read-only mode hides it", async () => {
    const h = await connect({ readOnly: true });
    const { tools } = await h.client.listTools();
    expect(tools.map((t) => t.name)).not.toContain(TOOL);
  });

  standardErrorCases({ tool: TOOL, args: { project: "Acme", integration: null }, method: "patch", path: "/projects/:project/monitoring", success: ok(CARE) });
});
