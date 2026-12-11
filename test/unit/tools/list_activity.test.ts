import { describe, expect, it } from "vitest";
import { activityEntry, list } from "../../helpers/fixtures.ts";
import { connect, data, errorOf, ok, on, recorded, standardErrorCases, summaryOf, useMsw } from "../../helpers/harness.ts";

useMsw();

const TOOL = "superflow_list_activity";

describe(TOOL, () => {
  it("lists API changes with filters and pagination", async () => {
    const body = list([activityEntry], { next_cursor: "c2" });
    on("get", "/activity", ok(body));
    const h = await connect();
    const result = await h.call(TOOL, { actor: "me", entity: "cmt_8f3k2", action: "updateComment", since: "7d", limit: 10 });
    expect(data(result)).toEqual(body);
    expect(summaryOf(result)).toBe(
      "Found 1 change. Latest: updateComment by Rakesh at 2026-10-08T10:00:00Z. Showing 1. More results exist. Call again with cursor=c2 for more.",
    );
    expect(recorded[0]?.query).toEqual({ actor: "me", entity: "cmt_8f3k2", action: "updateComment", since: "7d", limit: "10" });
  });

  it("defaults the limit to 25", async () => {
    on("get", "/activity", ok(list([])));
    const h = await connect();
    expect(summaryOf(await h.call(TOOL))).toBe("Found 0 changes.");
    expect(recorded[0]?.query).toEqual({ limit: "25" });
  });

  it("rejects a bad date before calling the API", async () => {
    const h = await connect();
    expect(errorOf(await h.call(TOOL, { since: "a while ago" })).code).toBe("invalid");
    expect(recorded).toHaveLength(0);
  });

  it("filters out blocked operations and blocked entity families (R-13)", async () => {
    const keptNotification = {
      id: "act_notif",
      at: "2026-10-08T10:01:00Z",
      actor: { id: "usr_7", email: "rakesh@agency.com", name: "Rakesh" },
      action: "updateNotificationSettings",
      entity: { type: "member", ids: ["usr_7"] },
      via: "mcp" as const,
    };
    const hidden = [
      { ...activityEntry, id: "act_key", action: "createApiKey", entity: { type: "api_key", ids: ["key_1"] } },
      { ...activityEntry, id: "act_int", action: "connectIntegration", entity: { type: "integration", ids: ["int_1"] } },
      { ...activityEntry, id: "act_lnk", action: "createReviewLink", entity: { type: "review_link", ids: ["lnk_1"] } },
      { ...activityEntry, id: "act_inv", action: "inviteMembers", entity: { type: "invite", ids: ["inv_1"] } },
      { ...activityEntry, id: "act_rm", action: "removeMember", entity: { type: "member", ids: ["usr_2"] } },
      { ...activityEntry, id: "act_att", action: "addCommentAttachment", entity: { type: "comment", ids: ["cmt_1"] } },
      { ...activityEntry, id: "act_prefix", action: "unknownAction", entity: { type: "other", ids: ["lnk_99"] } },
    ];
    on("get", "/activity", ok(list([activityEntry, keptNotification, ...hidden])));
    const h = await connect();
    const result = await h.call(TOOL);
    expect((data(result) as { items: Array<{ id: string }> }).items.map((item) => item.id)).toEqual(["act_1", "act_notif"]);
    expect(summaryOf(result)).toContain("Found 2 changes.");
  });

  standardErrorCases({ tool: TOOL, args: {}, method: "get", path: "/activity", success: ok(list([activityEntry])) });
});
