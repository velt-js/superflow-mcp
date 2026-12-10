# Example prompts

Things to ask your assistant once `@usesuperflow/mcp` is connected. Names, domains,
emails and comment links all work: the server resolves them.

## The basics

1. Show me open comments on usesuperflow.ai/pricing.
2. How many unresolved comments per page on the Acme project?
3. Which comments from guests have had no reply from us in 3 days?
4. Resolve everything tagged `copy` on the homepage.
5. Assign all high priority mobile comments on Acme to Jen.
6. What did the agents find in the last run? Which ones look like false positives?
7. Reply to the newest comment on acme.com/pricing: fixed, please check.
8. Draft a client update for Acme covering what was closed this week.

## Finding things

- What came in on Acme since yesterday?
- Find every comment that mentions checkout, across all projects.
- Show me this comment with its replies: https://acme.com/pricing?scommentId=8f3k2
- Which pages on Acme have no comments yet?
- What is assigned to me that is still open?
- Show me mobile comments on the pricing page.

## Counting and reporting

- How many comments did we resolve last week, by assignee?
- What is our average time to resolve on Acme, week by week?
- What is our median time to first reply on client comments?
- Which of my sites has the most open comments?
- Export every resolved comment on Acme from this week as markdown.

## Changing things

The assistant asks before it writes. Bulk changes are a dry run first.

- Resolve the comment about the price table on Acme with a note saying the copy was updated.
- Reopen that comment, the fix did not work on mobile.
- Set every open comment tagged `legal` on Acme to high priority.
- Leave a comment on https://acme.com/pricing saying the price table is cut off on mobile.
- Attach https://files.example.com/fix.png to that comment.

## Running the workspace

These use the admin tools. Deletes, removals and merges show a preview first. No tool
sends an invite or removes anyone: people are invited and removed in the Superflow portal
(Settings > Users).

- Create a project for client Northwind at northwind-dental.com on Webflow and give me the install snippet.
- Is the Superflow snippet live on acme.com yet?
- Hide the Superflow toolbar on Acme's site. (Guest mode is turned on in the Superflow portal, not from the assistant.)
- Add staging.acme.com as an extra domain for Acme.
- Who are the guests on Acme? (Removing one is done in the Superflow portal.)
- Reassign all of Jen's open comments to Rakesh. (Removing Jen from the workspace is done in the Superflow portal.)
- Add an "In review" status to Acme, between Open and Resolved.
- Merge the tag "Copy text" into "copy".
- How many member seats do we have left?
- Which agent used the most AI credits this month?
- What did the API change on Acme in the last week, and who did it?
- Switch my email digest to weekly and only email me about my own threads.
- Archive the Acme project, we are done with it.

## Agents and integrations

Runs spend AI credits: the assistant estimates first and asks. Pushes and Slack posts land
in your team's own tools, so it asks before those too.

- Estimate a full run of the Pre-Launch pack on Acme, then run it.
- Is the run finished yet? What did it find, by severity?
- Which findings from the last run look like false positives?
- Create a custom agent that checks every footer has the copyright line and a privacy link.
- Add the Legal footer agent to the Pre-Launch pack.
- Run the Pre-Launch pack on Acme every Monday at 9am Berlin time.
- Which schedules do we have, and did the last runs go through?
- Push the critical comments on Acme's pricing page to Jira, project WEB (id 10001).
- Connect our Jira to Superflow.
- Post the open critical comments on Acme to #design-feedback in Slack.

## Prompts that ship with the server

Your client may show these as slash commands or templates.

- `triage`: group open comments by page and propose priority and assignee.
- `stale_threads`: threads waiting on your team for N days, with one nudge per assignee.
- `client_update`: what closed, what is open, what we need from the client.
- `agent_findings_review`: review an agent run (the latest one by default) and flag likely false positives.
- `find_duplicates`: near-duplicate comments and which to keep.
- `launch_checklist`: install status, guests, open comments by priority, and pages nobody has reviewed.
- `onboard_client`: create a project for a new client, hand over the install snippet and check it, and say how to invite their reviewers in the portal.
- `prelaunch_run`: estimate the credits, run the agents, summarize the findings by severity, and offer to push the critical ones to Jira.
