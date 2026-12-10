// Guest admin tools: list a project's guests. Members and guests are invited and removed in the
// Superflow portal (Settings > Users), not from here.
import type { ListEnvelope, Member } from "../client/types.ts";
import { okResult, plural } from "../lib/format.ts";
import { READ_HINTS, defineTool } from "./define.ts";
import { asData, nameList } from "./helpers.ts";
import { projectRefSchema } from "./schemas.ts";

export const listGuests = defineTool({
  name: "superflow_list_guests",
  title: "List guests",
  description: [
    "List the guests of one project: clients and reviewers invited to that project only, with when they were invited.",
    "Use it to see who a project is shared with. Guests are invited and removed in the Superflow portal (Settings > Users), not with a tool.",
    "For your team plus a project's guests use superflow_list_members with project.",
    'Example: {"project": "Acme Dental"}',
  ].join("\n"),
  inputSchema: { project: projectRefSchema },
  annotations: READ_HINTS,
  write: false,
  async run(args, { api }) {
    const list = await api.call<ListEnvelope<Member>>("listProjectGuests", { path: { project: args.project } });
    const items = list.items ?? [];
    const names = items.map((g) => (g.email ? `${g.name} (${g.email})` : g.name));
    const summary = `${plural(items.length, "guest")} on project "${args.project}"${names.length ? `: ${nameList(names, 8)}` : ""}.`;
    return okResult(summary, asData(list));
  },
});

export const memberTools = [listGuests];
