// Response shapes from CONTRACT section 5. Hand-written, kept loose where the API may
// add fields later. The package passes API JSON through as structuredContent, so these
// types only cover the fields the package reads to build summaries.

export type Priority = "none" | "low" | "medium" | "high" | "critical";
export type Device = "desktop" | "mobile" | "tablet" | "unknown";
export type AuthorType = "member" | "guest" | "agent";
export type CommentSource = "widget" | "agent" | "api" | "figma" | "voice" | "extension";

export interface EntityRef {
  id: string | null;
  name: string;
}

export interface Candidate {
  id: string;
  name: string;
  url?: string;
  project?: string;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  hint: string;
  candidates: Candidate[];
  preview?: BulkPreview;
}

/** Section 5.1. */
export interface CommentCompact {
  id: string;
  project: string;
  project_id: string;
  page_url: string | null;
  text: string;
  status: string;
  priority: Priority;
  assignees: string[];
  author: string;
  tags: string[];
  reply_count: number;
  has_attachments: boolean;
  device: Device;
  age_days: number | null;
  last_activity_at: string | null;
  /** The kind of problem the comment is about (an agent finding's kind, or one a person attached). */
  rule_key: string | null;
  /** An agent finding's suggested fix, cut to 300 characters. */
  suggested_fix: string | null;
  /** A person rejected this agent finding: it keeps its status but is not open. */
  rejected?: boolean;
  url: string;
}

/** A rejected agent finding's reject: the reason (or the person's words), who and when. */
export interface Rejection {
  reason: string | null;
  by: Person | null;
  at: string | null;
}

export interface Person {
  id: string;
  name: string;
  type?: AuthorType;
  email?: string;
}

export interface Attachment {
  id: string;
  name: string;
  url: string;
  size: number | null;
  content_type?: string | null;
}

export interface Anchor {
  selector: string | null;
  xpath: string | null;
  x: number | null;
  y: number | null;
  element_text: string | null;
  viewport: { width: number; height: number } | null;
  device: Device;
}

/** Section 5.3. */
export interface Reply {
  id: string;
  comment_id?: string;
  text: string;
  author: Person;
  attachments: Attachment[];
  created_at: string;
  updated_at: string;
  edited: boolean;
}

/** Section 5.2. */
export interface CommentFull {
  id: string;
  project: { id: string; name: string };
  page: { id: string; url: string; title: string | null } | null;
  text: string;
  status: { id: string; name: string; is_resolved: boolean };
  priority: Priority;
  assignees: Person[];
  author: Person;
  tags: string[];
  anchor: Anchor | null;
  screenshot_url: string | null;
  metadata: Record<string, unknown> | null;
  source: CommentSource;
  rule_key: string | null;
  agent: {
    id: string;
    name: string;
    run_id: string | null;
    severity: string | null;
    confidence: number | null;
    issue_type: string | null;
    problem: string | null;
    suggested_fix: string | null;
  } | null;
  /** Set when a person rejected this agent finding (it keeps its status but is not open), else null. */
  rejected?: Rejection | null;
  external_links: ExternalLink[];
  attachments: Attachment[];
  replies?: Reply[];
  reply_count: number;
  last_activity_at: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  resolved_by: Person | null;
  age_days: number | null;
  url: string;
  screenshot_status?: string;
}

/** Section 5.5. */
export interface Project {
  id: string;
  name: string;
  site_url: string | null;
  platform: string;
  install_status: string;
  archived: boolean;
  open_comment_count: number | null;
  created_at: string | null;
  url: string;
  member_count?: number;
  guest_count?: number;
  total_comment_count?: number | null;
  statuses?: Status[];
  /** Phase 2: GET /projects/{project} only. */
  settings?: ProjectSettings;
  /** Phase 2: GET /projects/{project} only. */
  install?: ProjectInstall;
}

/** CONTRACT-P2 section 2. */
export interface ProjectSettings {
  guest_comments: boolean;
  guest_sign_in: boolean;
  comments_disabled: boolean;
  toolbar_enabled: boolean;
  query_params_as_pages: boolean;
}

export interface ProjectInstall {
  platform: string;
  status: string;
  verified_by: string | null;
  script_tag_detected_at: string | null;
}

/** Section 5.6. */
export interface Page {
  id: string;
  project_id: string;
  url: string;
  title: string | null;
  open_comment_count: number | null;
  total_comment_count: number | null;
  last_comment_at: string | null;
  last_screenshot_at: string | null;
}

/** Section 5.7. */
export interface Member {
  id: string;
  name: string;
  email: string | null;
  type: "member" | "guest";
  role?: "owner" | "admin";
  project_ids: string[] | null;
  invited_at?: string | null;
  last_active_at: string | null;
}

/** Section 5.8. */
export interface Status {
  id: string;
  project_id: string | null;
  name: string;
  color: string | null;
  order: number;
  is_resolved: boolean;
  is_default: boolean;
}

/** Section 5.9. */
/** A tag is workspace-wide; its id is derived from its name. */
export interface Tag {
  id: string;
  name: string;
  color: string | null;
  /** Scanned comments that carry it. */
  usage_count: number | null;
}

/**
 * What a rewrite of a tag on its comments did (rename, recolor, delete, merge): one call
 * rewrites at most 500 comments that need it, starting at `cursor` (or the start).
 */
export interface TagRewrite {
  /**
   * Comments Velt did not rewrite in this call (the 1,000-comment update window, or a refused
   * batch). A call without a cursor retries them; those outside the window never change.
   */
  failed: number;
  /** True only when next_cursor is null and failed is 0. */
  complete: boolean;
  /** Where the next call starts (just after the last comment this one read), or null at the end. */
  next_cursor: string | null;
  /** How many comments this call read, and whether it read to the end. */
  scan: Scan;
}

/** PATCH /tags/{tag}: the tag as it is now, and the comments rewritten. */
export interface TagWrite extends Tag, TagRewrite {
  comments_updated: number;
}

/** Section 5.10. */
export interface Me {
  member: { id: string; name: string; email: string | null; role: string };
  organization: { id: string; name: string; plan: string | null };
  scopes: string[];
  /** kind: pat for an API key (sf_pat_), oauth for a sign-in (sf_at_: @usesuperflow/mcp login, Claude, Cursor). */
  key: { kind: "pat" | "oauth"; label: string | null; created_at: string | null; expires_at: string | null };
}

export interface Scan {
  scanned: number;
  complete: boolean;
}

/** Section 5.11. */
export interface ListEnvelope<T> {
  items: T[];
  next_cursor: string | null;
  total?: number;
  applied_filters?: Record<string, unknown>;
  scan?: Scan;
}

export interface StatsRow {
  key: string | null;
  label: string;
  count: number;
  avg_hours_to_resolve?: number | null;
  median_hours_to_first_reply?: number | null;
}

export interface StatsResponse {
  rows: StatsRow[];
  total: number;
  applied_filters?: Record<string, unknown>;
  scan?: Scan;
  approximate_metrics?: string[];
}

export interface ExportResponse {
  format: "csv" | "json" | "markdown";
  row_count: number;
  content: string | null;
  download_url: string | null;
  expires_at: string | null;
  applied_filters?: Record<string, unknown>;
  scan?: Scan;
}

export interface DeleteResponse {
  deleted: true;
  id: string;
}

export interface ResolveResponse {
  comment: CommentFull;
  changed: boolean;
  note_reply_id: string | null;
  /** An agent finding's resolve queues a verify rescan of its page (not an imported finding's: see no_rescan_reason). */
  verify?: VerifyInfo;
}

/** The verify rescan an agent finding's resolve queued, or why none was. */
export interface VerifyInfo {
  queued: boolean;
  already_pending: boolean;
  run_id: string | null;
  /** imported_finding: Superflow cannot rerun the outside agent that found it, so nothing was queued or charged. */
  no_rescan_reason?: "imported_finding" | null;
}

export interface CreateReplyResponse {
  reply: Reply;
  unresolved_mentions: string[];
}

export interface BulkPreview {
  would_update: number;
  sample: CommentCompact[];
}

export interface BulkDryRunResponse extends BulkPreview {
  dry_run: true;
  /** Selected comments already in the target state (skipped). */
  already_in_state: number;
  /** Comments the run would not write, with why (a tag change on a comment whose tags could not be read). Not in would_update. */
  failed?: Array<{ id: string; error: string }>;
  applied_filters?: Record<string, unknown>;
  scan?: Scan;
}

export interface BulkRunResponse {
  dry_run: false;
  updated: number;
  /** Selected comments already in the target state (skipped, no note posted). */
  unchanged: number;
  failed: Array<{ id: string; error: string }>;
}

// ---------------------------------------------------------------------------------------------
// Phase 2 (CONTRACT-P2): admin responses.
// ---------------------------------------------------------------------------------------------

export interface CreatedProject extends Project {
  guest_invites?: Array<{ email: string; sent: boolean }>;
}

/** Archive and unarchive. */
export interface ProjectChangeResponse {
  project: Project;
  changed: boolean;
}

export interface DeleteProjectResponse {
  deleted: true;
  id: string;
}

export interface InstallSnippet {
  script_tag: string;
  platform: string;
  steps: string[];
  docs_url: string | null;
}

export type InstallVerdict = "installed" | "different_project_installed" | "not_installed" | "inconclusive";

export interface VerifyInstallResponse {
  verdict: InstallVerdict;
  reason: string;
  /** The compact project after the check. */
  project: Project;
}

/** POST /projects/{project}/pages: the page, with created false (HTTP 200) when it already existed. */
export interface AddedPage extends Page {
  created: boolean;
}

export interface RemovePageResponse {
  removed: true;
  id: string;
  /** Deleted for good. */
  comments_deleted: number;
}

export interface SeatCount {
  used: number;
  total: number | null;
}

export type InviteSkipReason = "already_member" | "already_guest" | "duplicate";

export interface InviteResponse {
  invited: Array<{ email: string; sent: boolean }>;
  /** Every email skipped is still a 201. */
  skipped: Array<{ email: string; reason: InviteSkipReason | string }>;
  /** used counts users plus pending invites; total null means unlimited. */
  seats: { before: SeatCount; after: SeatCount };
}

/** The 409 needs_confirmation preview of DELETE /members/{member}. */
export interface RemoveMemberPreview {
  member: Member;
  open_assigned_count: number;
  /** Only when the count's scan stopped early. */
  scan?: Scan;
}

export interface RemoveMemberResponse {
  removed: true;
  id: string;
  reassigned: number;
  still_assigned: number;
}

export interface RemoveGuestResponse {
  removed: true;
  id: string;
  project: string;
}

/** Every status response carries the workspace's custom statuses switch and a hint (null when on). */
export interface CustomStatusFlag {
  custom_statuses_enabled: boolean;
  hint: string | null;
}

export type StatusWriteResponse = Status & CustomStatusFlag;

/** PUT /statuses/order: a list envelope plus the flag. */
export type StatusOrderResponse = ListEnvelope<Status> & CustomStatusFlag;

export interface DeleteStatusResponse extends CustomStatusFlag {
  deleted: true;
  id: string;
  comments_moved: number;
}

export interface DeleteTagResponse extends TagRewrite {
  deleted: true;
  id: string;
  removed_from: number;
}

export interface MergeTagsResponse extends TagRewrite {
  merged: true;
  from: string;
  into: string;
  comments_updated: number;
}

export interface SeatUsage {
  used: number;
  invited: number;
  total: number | null;
}

export interface Organization {
  id: string;
  name: string | null;
  plan: string | null;
  owner: { name: string | null; email: string | null };
  seats: { members: SeatUsage; guests: SeatUsage };
  projects: { used: number; total: number | null };
  credits: {
    balance: number;
    included_remaining: number;
    purchased_remaining: number;
    auto_refill: { enabled: boolean; threshold?: number; pack?: string };
  } | null;
  created_at: string | null;
}

export interface CreditUsageRow {
  /** prj_ or agt_ id, a UTC day (YYYY-MM-DD), or "none". */
  key: string;
  label: string;
  credits: number;
  runs: number;
}

export interface CreditUsageResponse {
  rows: CreditUsageRow[];
  total_credits: number;
  applied_filters?: Record<string, unknown>;
  scan?: Scan;
}

export interface ActivityEntry {
  id: string;
  at: string | null;
  actor: { id: string | null; email: string | null; name: string | null };
  /** The operationId of the write. */
  action: string;
  entity: { type: string | null; ids: string[] };
  via: "api" | "mcp";
}

export interface ReviewLink {
  id: string;
  project_id: string;
  url: string;
  created_at: string | null;
  created_by: { id: string | null; email: string | null };
  /** Only on create: who can see the project through the link. */
  note?: string;
}

/** Idempotent: an already revoked link answers the same. */
export interface RevokeReviewLinkResponse {
  revoked: true;
  id: string;
}

export interface Billing {
  plan: string | null;
  valid: boolean;
  billing_status: string | null;
  trial_ends_at: string | null;
  period_ends_at: string | null;
  subscription: { status: string | null; interval: string | null; owned_by_you: boolean | null; live_count: number } | null;
  /** False when Stripe could not be asked; then next_step is manage. */
  subscription_checked: boolean;
  next_step: "subscribe" | "manage";
  manage_url: string;
}

export interface Invoice {
  id: string;
  number: string | null;
  /** draft, open, paid, uncollectible or void. */
  status: string | null;
  currency: string;
  /** Smallest currency unit (cents). */
  amount_due: number;
  amount_paid: number;
  total: number;
  created_at: string | null;
  period_start: string | null;
  period_end: string | null;
  hosted_invoice_url: string | null;
  pdf_url: string | null;
}

export interface InvoiceList {
  items: Invoice[];
  next_cursor: null;
  applied_filters: Record<string, unknown>;
  manage_url: string;
}

export interface SiteMonitoring {
  project: { id: string; name: string | null };
  /** care: monitoring runs agents on a schedule. watch: Version history only. */
  mode: "care" | "watch";
  monitored: boolean;
  cadence: "daily" | "weekly" | "off" | null;
  timezone: string | null;
  agents: string[];
  /** The run in progress, null when none. */
  active_run: { version: number; status: string; started_at: string | null } | null;
  last_run_at: string | null;
  last_run_status: string | null;
  score: number | null;
  version_history: { enabled: boolean; frequency: string | null; hour: number | null; timezone: string | null };
  /** Where each finished Site Care run is POSTed. version 2 is the getSiteCareRun body. */
  webhook_report?: { url: string; version: 1 | 2 } | null;
  /** The Slack channel each finished run is posted to. */
  slack_report?: { channel: string | null; team: string | null } | null;
  /** The Vercel project or GitHub repository whose deploys start a run. */
  deploy_link?: { provider: "vercel" | "github"; project: string | null } | null;
  /** The site's check trigger URL (made and shown once in Superflow, never through the API). */
  check_hook?: { on: boolean; created_at: string | null; last_used_at: string | null };
  /** Only on an update that turned monitoring on for the first time. */
  first_run?: { version: number } | null;
}

/** 202 from runSiteCare. */
export interface SiteCareRunStarted {
  run_id: string;
  number: number;
  status: "queued";
  project: { id: string; name: string | null };
}

/** One finding of a failing check in a Site Care run result: what, where and how to fix. */
export interface SiteCareFinding {
  page_url: string;
  path: string;
  severity: string;
  problem: string;
  detail?: string;
  element_text?: string;
  snippet?: string;
  box?: Record<string, unknown>;
  suggested_fix?: string;
  comment_id?: string;
}

export interface SiteCareFailingCheck {
  rule_key: string | null;
  title: string;
  severity: string;
  advisory: boolean;
  fix_guide: string | null;
  open_count: number;
  page_count: number;
  findings: SiteCareFinding[];
  /** R6: on a check with no finding in this run, the run that last found it. null otherwise. */
  carried_from: { run_id: string; run_number: number; url: string | null } | null;
  /** R6: a check with no finding here and no earlier run that found it. */
  findings_note?: "not_checked_this_run";
}

/** getSiteCareRun, the same body as the detailed (version 2) webhook. */
export interface SiteCareRun {
  event: string;
  version: number;
  sent_at: string | null;
  site: { project_id: string; name: string; url: string };
  run: {
    id: string;
    number: number;
    trigger: string;
    status: string;
    reason: string | null;
    started_at: string | null;
    finished_at: string | null;
    pages_checked: number;
    pages_tracked: number;
    source: { kind: string; ref: string | null; url: string | null } | null;
  };
  score: number | null;
  checks_state: "listed" | "unsettled" | "unavailable";
  failing_check_count: number | null;
  failing_checks: SiteCareFailingCheck[];
  findings_state: "complete" | "capped";
  links: { superflow: string | null; report: string | null; api: string | null };
}

export interface SiteForm {
  id: string;
  page_url: string;
  selector: string;
  action: string;
  method: string;
  test_enabled: boolean;
  daily_test: boolean;
  accepted_test_leads_at: string | null;
  delivery_verified_at: string | null;
  last_test_at: string | null;
  last_result: string | null;
  last_result_detail: string | null;
  delivery_state: string | null;
  delivery_note: string | null;
  missing_since: string | null;
}

export interface FormList {
  project: { id: string; name: string | null };
  data: SiteForm[];
  notice: string;
  test_email: string;
}

export interface UpdatedForm {
  project: { id: string; name: string | null };
  form: SiteForm;
}

export interface ApiKey {
  id: string;
  kind: "api_key" | "oauth";
  label: string;
  client_name: string | null;
  scopes: string[];
  created_at: string | null;
  last_used_at: string | null;
  expires_at: string | null;
  current: boolean;
}

export interface CreatedApiKey {
  key: ApiKey;
  /** sf_pat_ token, returned once. */
  token: string;
  note: string;
}

export interface RevokedApiKey {
  revoked: true;
  id: string;
  current: boolean;
}

export type NotificationLevel = "all" | "mine" | "none";

export interface NotificationSettings {
  email_digest: { enabled: boolean; cadence: "daily" | "weekly" | "monthly" };
  inbox: NotificationLevel;
  email: NotificationLevel;
}

// ---------------------------------------------------------------------------------------------
// Phase 3: agents, runs, schedules, integrations (the backend's OpenAPI document).
// ---------------------------------------------------------------------------------------------

/** An issue or task created from a comment in a connected tool (Phase 3 push). */
export interface ExternalLink {
  /** jira, asana, clickup or monday. */
  type: string;
  /** Issue key or task id. */
  key: string | null;
  url: string | null;
}

export interface IdName {
  id: string;
  name: string;
}

/** A reference whose name the API may not know. */
export interface Ref {
  id: string;
  name: string | null;
}

export type AgentKind = "built_in" | "custom";

export interface Agent {
  id: string;
  name: string;
  description: string;
  kind: AgentKind;
  enabled: boolean;
  packs: IdName[];
  /** In Superflow's default run set. */
  is_default: boolean;
  created_at: string | null;
  updated_at: string | null;
  /** GET /agents/{agent} and writes: the custom agent's instructions; null for built-in agents. */
  instructions?: string | null;
  /** Duplicate only: what was not copied. */
  note?: string | null;
}

export interface DeleteAgentResponse {
  deleted: true;
  id: string;
  /** Schedules the agent was taken out of. A schedule left with no agents is turned off. */
  schedules_updated: number;
}

export interface AgentPack {
  id: string;
  name: string;
  description: string;
  agent_ids: string[];
  agent_count: number;
  system: boolean;
}

export type PricingMode = "scan" | "flat" | "token";
export type RunScope = "page" | "list" | "site";

export interface RunEstimate {
  /** null in token pricing mode. */
  credits: number | null;
  credits_display: string;
  pricing_mode: PricingMode;
  page_count: number | null;
  band: string | null;
  is_rescan: boolean;
  balance: number | null;
  sufficient: boolean;
  auto_refill_enabled: boolean;
  agents: IdName[];
  note: string;
}

export type RunStatus = "queued" | "running" | "done" | "failed" | "partial";

export type RunTrigger =
  | "manual"
  | "schedule"
  | "deploy"
  | "change"
  | "resolve"
  | "approval"
  | "mcp"
  | "api"
  | "uptime"
  | "standalone"
  | "workflow";

/** How the newest run of a schedule went. */
export type ScheduleRunStatus =
  | "started"
  | "skipped_insufficient_credits"
  | "skipped_no_changes"
  | "skipped_creator_removed"
  | "skipped_no_agents"
  | "in_progress"
  | "failed_to_start";

export interface RunExecution {
  /** run_<executionId>: readable on its own with GET /runs/{run}. */
  id: string;
  /** Null when the execution's record is gone (status missing). */
  agent: Ref | null;
  /** running, passed, failed, partial, error or skipped; missing (final) when its record is gone. */
  status: string;
  findings: number | null;
}

export interface Run {
  id: string;
  project: Ref;
  agents: Ref[];
  scope: RunScope;
  pages_requested: string[];
  status: RunStatus;
  /** The scan's charge; 0 once it was refunded or its debit failed. */
  credits_charged: number | null;
  findings_count: number | null;
  started_at: string | null;
  finished_at: string | null;
  /**
   * What started the run: api or mcp (this API), workflow (a schedule), manual (the portal),
   * schedule, deploy, change, resolve or uptime (Always-on Monitoring), approval, standalone.
   */
  trigger: RunTrigger;
  created_by: { id: string | null; email: string | null };
  executions: RunExecution[];
}

/** A run finding: a compact comment plus the agent's severity and confidence. */
export interface Finding extends CommentCompact {
  severity: string | null;
  confidence: number | null;
}

export interface Schedule {
  id: string;
  project: Ref;
  cron: string;
  timezone: string;
  /** The agents every run uses, fixed when the schedule was saved (named, a pack's members or the default agents). */
  agents: Ref[];
  /** Set when the agents came from a pack. */
  pack: Ref | null;
  scope: RunScope;
  pages: string[];
  enabled: boolean;
  next_run_at: string | null;
  last_run: { run_id: string | null; at: string | null; status: ScheduleRunStatus } | null;
  created_by: { id: string | null; email: string | null };
}

export interface DeleteScheduleResponse {
  deleted: true;
  id: string;
}

export type IntegrationType = "slack" | "jira" | "asana" | "clickup" | "monday" | "github" | "vercel";

export interface Integration {
  id: string;
  type: IntegrationType;
  name: string;
  /** Slack channel or Jira site; null for GitHub and Vercel. */
  detail: string | null;
  status: "connected" | "needs_reauth";
  connected_at: string | null;
}

export interface ConnectLink {
  type: IntegrationType;
  url: string;
  note: string;
}

export interface PushCommentResponse {
  comment: CommentFull;
  link: ExternalLink;
  /** True when the comment already had an item in this tool: that link, and nothing created. */
  already_linked: boolean;
}

/** A refused post is a 502 upstream error, so a 200 always has ok: true. */
export interface SlackPostResponse {
  ok: boolean;
  permalink: string | null;
  channel: string | null;
  comments_posted: number;
}

