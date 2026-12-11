// Tool registry. The order here is the order clients see in tools/list.
import type { z } from "zod";
import { agentTools } from "./agents.ts";
import { analyticsTools } from "./analytics.ts";
import { commentTools } from "./comments.ts";
import type { ToolDefinition } from "./define.ts";
import { findingTools } from "./findings.ts";
import { lookupTools } from "./lookups.ts";
import { memberTools } from "./members.ts";
import { notificationTools } from "./notifications.ts";
import { organizationTools } from "./organization.ts";
import { pageTools } from "./pages.ts";
import { playbookTools } from "./playbooks.ts";
import { projectTools } from "./projects.ts";
import { billingTools } from "./billing.ts";
import { checkTools } from "./checks.ts";
import { runTools } from "./runs.ts";
import { scheduleTools } from "./schedules.ts";
import { siteTools } from "./sites.ts";
import { statusTools } from "./statuses.ts";
import { tagTools } from "./tags.ts";

export type { ToolContext, ToolDefinition, ToolHints } from "./define.ts";

export const tools: ReadonlyArray<ToolDefinition<z.ZodRawShape>> = [
  // Playbooks first: for multi-step jobs the model should read one before anything else.
  ...playbookTools,
  // Phase 1: lookups and comments.
  ...lookupTools,
  ...commentTools,
  // Addendum: checks (the Checks Engine), the layer above comments.
  ...checkTools,
  // Addendum: site settings (monitoring mode, time zone, form tests).
  ...siteTools,
  // Phase 2: admin.
  ...projectTools,
  ...pageTools,
  ...memberTools,
  ...statusTools,
  ...tagTools,
  ...organizationTools,
  ...analyticsTools,
  // Addendum: billing reads (buying stays in the portal).
  ...billingTools,
  ...notificationTools,
  // Phase 3: agents, runs, schedules.
  ...agentTools,
  ...runTools,
  // Addendum: findings from your own agent.
  ...findingTools,
  ...scheduleTools,
];

export const TOOL_NAMES: readonly string[] = tools.map((tool) => tool.name);
export const WRITE_TOOL_NAMES: readonly string[] = tools.filter((tool) => tool.write).map((tool) => tool.name);

/**
 * Tools removed for security (10 Dec 2026), each with where the job is done instead: they grant
 * or take away access, put a credential in the conversation, send a site's data to an outside
 * address, hand out a payment link, or return connection, OAuth, API key or webhook data. Do not
 * add them back. The bridge drops them from a hosted tools/list (an older hosted server may still
 * list them) and refuses a call to one without sending it.
 */
export const REMOVED_TOOLS: Readonly<Record<string, string>> = {
  superflow_invite_member: "Members are invited in the Superflow portal under Settings > Users.",
  superflow_invite_guest: "Guests are invited in the Superflow portal under Settings > Users.",
  superflow_create_api_key: "API keys are created in the Superflow portal under Settings > Integrations > API keys.",
  superflow_create_review_link: "Review links are made in the Superflow portal, in the project's share settings.",
  superflow_list_review_links: "Review links are seen in the Superflow portal, in the project's share settings.",
  superflow_revoke_review_link: "Review links are revoked in the Superflow portal, in the project's share settings.",
  superflow_set_site_webhook: "A site's webhook report is set in the Superflow portal, in the site's Site Care settings.",
  superflow_remove_member: "Members are removed in the Superflow portal under Settings > Users.",
  superflow_remove_guest: "Guests are removed from a project in the Superflow portal under Settings > Users.",
  superflow_get_payment_link:
    "Plans are picked and paid for in the Superflow portal under Settings > Billing. superflow_get_billing shows the current plan.",
  // No connection, OAuth, API key or webhook data (10 Dec 2026). Without the integration list the
  // Slack post and the tracker push cannot find a connection, so they go too.
  superflow_list_integrations: "Connected tools (Slack, Jira, Asana, ClickUp, Monday) are seen in the Superflow portal under Settings > Integrations.",
  superflow_get_integration: "Connected tools (Slack, Jira, Asana, ClickUp, Monday) are seen in the Superflow portal under Settings > Integrations.",
  superflow_connect_integration: "Tools are connected in the Superflow portal under Settings > Integrations.",
  superflow_post_to_slack: "Posting to Slack is done from the Superflow portal.",
  superflow_push_comment: "Pushing a comment to Jira, Asana, ClickUp or Monday is done from the Superflow portal.",
  superflow_list_api_keys: "API keys are seen in the Superflow portal under Settings > Integrations > API keys.",
  superflow_revoke_api_key: "API keys are revoked in the Superflow portal under Settings > Integrations > API keys.",
  // Re-audit (R-08): no remote attachment URL fetches over MCP.
  superflow_add_attachment: "Attachments are added in the Superflow portal or toolbar, never by fetching a remote URL over MCP.",
};
export const REMOVED_TOOL_NAMES: readonly string[] = Object.keys(REMOVED_TOOLS);

/** The tools to register for a configuration: write tools are left out in read-only mode. */
export function toolsFor(options: { readOnly: boolean }): ReadonlyArray<ToolDefinition<z.ZodRawShape>> {
  return options.readOnly ? tools.filter((tool) => !tool.write) : tools;
}
