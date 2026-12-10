import { describe, expect, it } from "vitest";
import { project, projectFull } from "../../helpers/fixtures.ts";
import { connect, data, errorOf, fail, ok, on, recorded, standardErrorCases, summaryOf, useMsw } from "../../helpers/harness.ts";

useMsw();

const TOOL = "superflow_create_project";
const created = {
  ...projectFull,
  install_status: "not_installed",
  open_comment_count: 0,
  total_comment_count: 0,
  guest_invites: [],
};

describe(TOOL, () => {
  it("creates the project with a generated idempotency key", async () => {
    on("post", "/projects", ok(created, 201));
    const h = await connect();
    const result = await h.call(TOOL, {
      name: "Acme Dental",
      site_url: "https://acme.com",
      platform: "webflow",
    });
    expect(result.isError).toBeFalsy();
    expect(data(result)).toEqual(created);
    expect(summaryOf(result)).toBe(
      `Created project Acme Dental for https://acme.com (prj_1a2b). Next: get the script tag with superflow_get_install_snippet. Link: ${project.url}`,
    );
    const body = recorded[0]?.body as Record<string, unknown>;
    expect(body).toMatchObject({ name: "Acme Dental", site_url: "https://acme.com", platform: "webflow" });
    expect(typeof body.idempotency_key).toBe("string");
    expect(body).not.toHaveProperty("copy_settings_from");
    expect(body).not.toHaveProperty("guests");
  });

  it("keeps a given idempotency key and copy_settings_from", async () => {
    on("post", "/projects", ok(created, 201));
    const h = await connect();
    await h.call(TOOL, {
      name: "Acme Dental",
      site_url: "http://acme.com/",
      copy_settings_from: "Acme Labs",
      idempotency_key: "k-1",
    });
    expect(recorded[0]?.body).toMatchObject({ idempotency_key: "k-1", copy_settings_from: "Acme Labs" });
  });

  it("has no guests input and never sends guests to the API, even when a caller passes them", async () => {
    on("post", "/projects", ok(created, 201));
    const h = await connect();
    const { tools } = await h.client.listTools();
    const schema = tools.find((t) => t.name === TOOL)?.inputSchema;
    expect(Object.keys(schema?.properties ?? {})).not.toContain("guests");
    expect(JSON.stringify(schema)).not.toMatch(/invite/i);
    await h.call(TOOL, { name: "Acme Dental", site_url: "https://acme.com", guests: ["dana@acme.com"] });
    for (const request of recorded) expect(request.body as Record<string, unknown>).not.toHaveProperty("guests");
    expect(JSON.stringify(recorded.map((r) => r.body))).not.toContain("dana@acme.com");
  });

  it("retries a 503 because the request carries an idempotency key", async () => {
    on("post", "/projects", () => Response.json({ error: { code: "upstream", message: "Busy.", hint: "", candidates: [] } }, { status: 503 }), ok(created, 201));
    const h = await connect();
    const result = await h.call(TOOL, { name: "Acme Dental", site_url: "https://acme.com" });
    expect(result.isError).toBeFalsy();
    expect(recorded).toHaveLength(2);
    expect((recorded[0]?.body as { idempotency_key: string }).idempotency_key).toBe(
      (recorded[1]?.body as { idempotency_key: string }).idempotency_key,
    );
  });

  it("surfaces an existing project for the same domain as the candidate", async () => {
    on("post", "/projects", fail(409, {
      code: "ambiguous",
      message: "A project for acme.com already exists in this workspace.",
      candidates: [{ id: "prj_1a2b", name: "Acme Dental", url: project.url }],
    }));
    const h = await connect();
    const result = await h.call(TOOL, { name: "Acme", site_url: "https://acme.com" });
    expect(errorOf(result).candidates).toEqual([{ id: "prj_1a2b", name: "Acme Dental", url: project.url }]);
    expect(summaryOf(result)).toContain("Candidates: Acme Dental (prj_1a2b).");
  });

  it("needs a full http or https site URL, as the API does", async () => {
    const h = await connect();
    for (const site_url of ["acme.com", "ftp://acme.com"]) {
      expect(errorOf(await h.call(TOOL, { name: "Acme", site_url })).code).toBe("invalid");
    }
    expect(recorded).toHaveLength(0);
  });

  standardErrorCases({
    tool: TOOL,
    args: { name: "Acme Dental", site_url: "https://acme.com" },
    method: "post",
    path: "/projects",
    success: ok(created, 201),
  });
});
