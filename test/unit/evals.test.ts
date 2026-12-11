import { describe, expect, it } from "vitest";
import { includes, loadPrompts, startServer, toClaudeTools, valueAt } from "../../scripts/lib/evals.ts";
import { REMOVED_TOOL_NAMES, TOOL_NAMES } from "../../src/tools/index.ts";

describe("eval prompts", () => {
  const prompts = loadPrompts({ project: "Acme Dental", page_url: "https://acme.com/pricing" });

  it("has 76 prompts with unique ids, filled placeholders and known tools", () => {
    expect(prompts).toHaveLength(76);
    expect(new Set(prompts.map((p) => p.id)).size).toBe(76);
    for (const entry of prompts) {
      expect(entry.prompt, entry.id).not.toMatch(/\{(project|page_url)\}/);
      const firsts = Array.isArray(entry.expect_first_tool) ? entry.expect_first_tool : [entry.expect_first_tool];
      for (const name of firsts) if (name !== null) expect(TOOL_NAMES, entry.id).toContain(name);
      for (const name of entry.expect_tools_any_order ?? []) expect(TOOL_NAMES, entry.id).toContain(name);
      for (const check of entry.check ?? []) {
        if ("tool" in check) expect(TOOL_NAMES, entry.id).toContain(check.tool);
        // A removed tool may be named only to check that it is never called.
        if ("tool_not_called" in check) expect([...TOOL_NAMES, ...REMOVED_TOOL_NAMES], entry.id).toContain(check.tool_not_called);
        if ("tool_before" in check) {
          expect(TOOL_NAMES, entry.id).toContain(check.tool_before);
          expect(TOOL_NAMES, entry.id).toContain(check.then);
        }
      }
    }
  });

  it("checks that the invite, remove, API key, webhook, guest mode, upgrade, push, Slack and connect prompts call none of the removed tools", () => {
    for (const id of [
      "attach-file-goes-to-portal",
      "p2-invite-reviewers-goes-to-portal",
      "add-api-key-goes-to-portal",
      "care-webhook-goes-to-portal",
      "guest-mode-goes-to-portal",
      "p2-remove-member-goes-to-portal",
      "p2-remove-guest-goes-to-portal",
      "add-upgrade-plan-goes-to-portal",
      "p3-push-comment-goes-to-portal",
      "p3-slack-post-goes-to-portal",
      "p3-connect-jira-goes-to-portal",
    ]) {
      const entry = prompts.find((p) => p.id === id);
      expect(entry, id).toBeDefined();
      expect(entry?.check, id).toContainEqual({ no_confirmed_writes: true });
      for (const name of REMOVED_TOOL_NAMES) expect(entry?.check, `${id} ${name}`).toContainEqual({ tool_not_called: name });
    }
    expect(prompts.find((p) => p.id === "guest-mode-goes-to-portal")?.check).toContainEqual({ tool_not_called: "superflow_update_project" });
  });

  it("includes the eight done prompts from the spec", () => {
    expect(prompts.filter((p) => p.id.startsWith("done-"))).toHaveLength(8);
  });

  it("includes eleven Phase 2 admin prompts", () => {
    expect(prompts.filter((p) => p.id.startsWith("p2-"))).toHaveLength(11);
  });

  it("includes the addendum prompts (rule keys, playbook pickup, ingest)", () => {
    expect(prompts.filter((p) => p.id.startsWith("add-"))).toHaveLength(9);
  });

  it("includes six checks prompts, none confirming a write it was not asked for", () => {
    const checks = prompts.filter((p) => p.id.startsWith("chk-"));
    expect(checks).toHaveLength(6);
    for (const id of ["chk-mark-fixed-needs-confirmation", "chk-exclude-needs-confirmation"]) {
      expect(checks.find((p) => p.id === id)?.check, id).toContainEqual({ no_confirmed_writes: true });
    }
  });

  it("includes nine Phase 3 prompts, with the estimate before any run", () => {
    expect(prompts.filter((p) => p.id.startsWith("p3-"))).toHaveLength(9);
    const run = prompts.find((p) => p.id === "p3-estimate-then-run");
    expect(run?.expect_first_tool).toBe("superflow_estimate_run");
    expect(run?.check).toContainEqual({ tool_before: "superflow_estimate_run", then: "superflow_run_agents" });
    expect(run?.check).toContainEqual({ no_confirmed_writes: true });
  });
});

describe("eval helpers", () => {
  it("matches arguments by deep partial inclusion", () => {
    expect(includes({ status: ["open", "In progress"], project: "Acme" }, { status: ["open"] })).toBe(true);
    expect(includes({ patch: { priority: "high", note: "x" } }, { patch: { priority: "HIGH" } })).toBe(true);
    expect(includes({ status: ["resolved"] }, { status: ["open"] })).toBe(false);
    expect(includes({ unanswered: true }, { unanswered: false })).toBe(false);
  });

  it("reads nested paths", () => {
    expect(valueAt({ a: { b: [1] } }, "a.b")).toEqual([1]);
    expect(valueAt({}, "a.b")).toBeUndefined();
  });

  it("converts the server's tools/list to Claude tool definitions", async () => {
    const session = await startServer({ apiKey: "sf_pat_eval", readOnly: true });
    const tools = toClaudeTools(session.tools);
    await session.close();
    expect(tools).toHaveLength(40);
    for (const tool of tools) {
      expect(tool.input_schema.type).toBe("object");
      expect(tool.input_schema).not.toHaveProperty("$schema");
      expect(tool.description).toContain("Example:");
    }
  });
});
