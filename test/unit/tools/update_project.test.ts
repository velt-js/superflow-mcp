import { describe, expect, it } from "vitest";
import { projectDetail } from "../../helpers/fixtures.ts";
import { connect, data, errorOf, ok, on, recorded, seen, standardErrorCases, summaryOf, useMsw } from "../../helpers/harness.ts";

useMsw();

const TOOL = "superflow_update_project";

describe(TOOL, () => {
  it("sends only the fields given", async () => {
    on("patch", "/projects/:project", ok(projectDetail));
    const h = await connect();
    const result = await h.call(TOOL, {
      project: "Acme Dental",
      settings: { toolbar_enabled: true, query_params_as_pages: false },
      add_domains: ["https://staging.acme.com"],
    });
    expect(result.isError).toBeFalsy();
    expect(data(result)).toEqual(projectDetail);
    expect(recorded[0]?.body).toEqual({
      settings: { toolbar_enabled: true, query_params_as_pages: false },
      add_domains: ["https://staging.acme.com"],
    });
    expect(summaryOf(result)).toMatch(/^Updated\. Project Acme Dental \(https:\/\/acme\.com\): /);
  });

  it("has no guest mode settings, and says guest mode is changed in the portal", async () => {
    const h = await connect();
    const { tools } = await h.client.listTools();
    const tool = tools.find((t) => t.name === TOOL);
    const settings = (tool?.inputSchema.properties?.settings ?? {}) as { properties?: Record<string, unknown> };
    expect(Object.keys(settings.properties ?? {}).sort()).toEqual(["comments_disabled", "query_params_as_pages", "toolbar_enabled"]);
    expect(JSON.stringify(tool?.inputSchema)).not.toMatch(/guest_comments|guest_sign_in/);
    expect(tool?.description).toContain("Superflow portal");
    expect(tool?.description).not.toMatch(/guest_comments|guest_sign_in/);
  });

  it("sends nothing about guest mode when it is passed anyway", async () => {
    on("patch", "/projects/:project", ok(projectDetail));
    const h = await connect();
    const result = await h.call(TOOL, {
      project: "Acme Dental",
      name: "Acme Dental Group",
      settings: { guest_comments: true, guest_sign_in: true, toolbar_enabled: false },
    });
    expect(result.isError).toBeFalsy();
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.body).toEqual({ name: "Acme Dental Group", settings: { toolbar_enabled: false } });
    expect(JSON.stringify(recorded[0]?.body)).not.toMatch(/guest/);
  });

  it("sends no request when guest mode is all it is asked to change, and points to the portal", async () => {
    const h = await connect();
    const result = await h.call(TOOL, { project: "Acme Dental", settings: { guest_comments: true, guest_sign_in: true } });
    const error = errorOf(result);
    expect(error.code).toBe("invalid");
    expect(error.hint).toContain("Guest mode (guest comments, guest sign-in) is changed in the Superflow portal");
    expect(seen).toEqual([]);
  });

  it("renames a project", async () => {
    on("patch", "/projects/:project", ok({ ...projectDetail, name: "Acme Dental Group" }));
    const h = await connect();
    const result = await h.call(TOOL, { project: "prj_1a2b", name: "Acme Dental Group" });
    expect(recorded[0]?.body).toEqual({ name: "Acme Dental Group" });
    expect(summaryOf(result)).toContain("Updated. Project Acme Dental Group");
  });

  it("needs full URLs in add_domains", async () => {
    const h = await connect();
    expect(errorOf(await h.call(TOOL, { project: "Acme Dental", add_domains: ["staging.acme.com"] })).code).toBe("invalid");
    expect(seen).toEqual([]);
  });

  it("refuses an empty change, and explains that the site URL cannot change", async () => {
    const h = await connect();
    const result = await h.call(TOOL, { project: "Acme Dental", settings: {}, site_url: "https://new.acme.com" });
    const error = errorOf(result);
    expect(error.code).toBe("invalid");
    expect(error.hint).toContain("The site URL cannot change");
    expect(seen).toEqual([]);
  });

  standardErrorCases({
    tool: TOOL,
    args: { project: "Acme", name: "Acme Dental" },
    method: "patch",
    path: "/projects/:project",
    success: ok(projectDetail),
  });
});
