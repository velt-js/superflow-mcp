import { describe, expect, it } from "vitest";
import { list, project } from "../../helpers/fixtures.ts";
import { connect, data, ok, on, recorded, standardErrorCases, summaryOf, useMsw } from "../../helpers/harness.ts";

useMsw();

const TOOL = "superflow_list_projects";

describe(TOOL, () => {
  it("lists projects with a summary and pagination", async () => {
    const body = list([project], { next_cursor: "p2" });
    on("get", "/projects", ok(body));
    const h = await connect();
    const result = await h.call(TOOL, { query: "acme" });
    expect(result.isError).toBeFalsy();
    expect(data(result)).toEqual(body);
    expect(summaryOf(result)).toBe(
      "Found 1 project: Acme Dental. Showing 1. More results exist. Call again with cursor=p2 for more.",
    );
    expect(recorded[0]?.query).toEqual({ query: "acme", include_archived: "false", limit: "25" });
  });

  it("never hands back a cursor that skips rows trimmed for size (154 projects, 100 a page)", async () => {
    // Seen on prod 2 Dec 2026: the first page showed 65 rows but its cursor pointed at row 100.
    const items = Array.from({ length: 100 }, (_, i) => ({
      ...project,
      id: `prj_${String(i).padStart(3, "0")}`,
      name: `Client site ${i} ${"n".repeat(120)}`,
      site_url: `https://client-${i}.example.com/${"p".repeat(80)}`,
    }));
    on("get", "/projects", ok(list(items, { next_cursor: "offset100", total: 154 })));
    const h = await connect();
    const result = await h.call(TOOL, { limit: 100 });
    expect(result.isError).toBeFalsy();
    const shown = data<{ items: Array<{ id: string }>; next_cursor: string | null; truncated?: boolean }>(result);
    expect(shown.truncated).toBe(true);
    expect(shown.items.length).toBeLessThan(100);
    expect(shown.next_cursor).toBeNull();
    expect(JSON.stringify(result.content)).not.toContain("offset100");
    expect(summaryOf(result)).toContain(`same arguments and cursor but limit=${shown.items.length}`);
  });

  it("passes include_archived, limit and cursor", async () => {
    on("get", "/projects", ok(list([])));
    const h = await connect();
    await h.call(TOOL, { include_archived: true, limit: 5, cursor: "p2" });
    expect(recorded[0]?.query).toEqual({ include_archived: "true", limit: "5", cursor: "p2" });
  });

  standardErrorCases({ tool: TOOL, args: {}, method: "get", path: "/projects", success: ok(list([project])) });
});
