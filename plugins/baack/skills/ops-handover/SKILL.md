---
name: ops-handover
description: When someone leaves or is away, gather everything they hold in Baack (open tasks, deals they own, drafts waiting on them, threads waiting for their reply), propose who takes each, and make the reassignments the person confirms. Use when someone says "Kim is leaving, who picks up her work?", "Sam is off for three weeks", "hand over Alex's deals", or "cover for Jo while she's away". Not for balancing the team's load in general (work-workload), one reassignment (work-tasks), or changing anyone's access, which stays with a person.
---

# Handover

Read the `baack` skill first, `baack/references/tools-work.md` and
`baack/references/tools-crm.md`. Reassigning changes other people's work, so every
reassignment is shown and confirmed before it's made.

## Contract

- **Reads:** the person's open tasks (`list-tasks --assignee`), deals they
  own (`baack crm list-deals --assignee`), drafts and review tasks waiting
  on them (`list-drafts`, `list-tasks`), threads on their work waiting for
  a reply (`list-threads`), their inbox (`get-inbox`).
- **Writes**, only once confirmed: task assignees with a reason
  (`save-task`, one plan), deal owners (`baack crm save-deal`), and messages
  to the people taking work on (`notify`).
- **Never:** reassigns anything without a yes; changes the leaver's
  access, roles or tokens (a person does that in Baack's console); closes
  their work; messages customers about the change (drafts it for a person).

## Steps

1. **Who and why.** Whose work, leaving or away until when, and who's
   available to take things. For an absence, ask whether to hand over
   everything or only what's due before they're back.
2. **Gather:**

   ```sh
   baack work list-tasks --assignee <identity> <environment>
   baack crm list-deals --assignee <identity> <environment>
   baack content list-drafts <environment>
   baack community list-threads --unanswered <environment>
   baack work get-inbox --identity <identity> <environment>
   ```

   Keep the drafts, threads and inbox items that are theirs (review tasks
   assigned to them, threads on their tasks, pages or deals).
3. **Propose** a table per kind: item, due or value, what blocks it, who
   takes it, and why in a line (who knows the customer, who has room:
   `work-workload`'s numbers). Mark what can wait until they're back.
4. **Confirm** each line with the person. Change what they change.
5. **Tasks**, as one plan:

   ```json
   { "tasks": [ { "urn": "<task>", "assignee": "<identity>",
                  "reason": "Handover: Kim is away until 6 Jan; Sam knows the client." } ] }
   ```

   ```sh
   baack work save-task --input handover.json <environment>
   ```

   Apply with `--apply <planId>`.
6. **Deals**, each planned and applied with the CRM tool:

   ```sh
   baack crm save-deal --deal <deal> --assignee <identity> <environment>
   ```

7. **Drafts and threads:** a draft can't change hands; create a task for the
   new owner to pick it up (`save-task` with `--link-page`). Threads waiting
   for a reply: a task, or a draft reply through `community-threads`.
8. **Tell** each person taking work: one `notify` message with everything
   they took on, the text agreed first. Customers whose contact changes:
   draft the message for a person to send.

## Report

Who took what (tasks, deals, drafts, threads), what was left with the
person until they're back, messages left, and what a person still has to do
(access, customers to tell).
