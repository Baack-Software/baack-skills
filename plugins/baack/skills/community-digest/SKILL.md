---
name: community-digest
description: "Summarise a Baack group's activity for its owner, weekly or on request: new and pending members, opt-outs, the busiest threads, questions still waiting for the team, and anything that needs a person. Changes nothing. Use when someone asks \"what happened in the partners group this week?\", \"give me a group update\", or wants a regular summary. Not for replying (community-threads), finding everything unanswered across groups (community-unanswered), or work tasks (work-digest)."
---

# Group digest

Read the `baack` skill first, and `baack/references/tools-community.md`.
This skill reads and reports.

## Contract

- **Reads:** the group, its members (`list-members`), its threads and posts
  (`list-threads --group`, `get-thread`).
- **Writes:** nothing in the group. It can deliver the digest to the
  owner's inbox (`notify`), with the text shown first.
- **Never:** posts in the group; changes memberships; includes members'
  contact details; quotes private posts beyond what the owner needs.

## Steps

1. **Group and period:** which group, since when (default the last 7
   days).
2. **Read:**

   ```sh
   baack community list-members --group "<group>" <environment>
   baack community list-threads --group "<group>" <environment>
   baack community get-thread --thread <thread> <environment>
   ```

   Read the threads with posts in the period.
3. **Write the digest**, short:
   - **Members:** active, pending invitations (`PENDING_ACCEPTANCE`),
     requests to approve (`PENDING_APPROVAL`), new opt-outs, how many are
     outside the team.
   - **Activity:** threads with posts in the period, busiest first, a line
     each on what they're about.
   - **Waiting on the team:** threads whose last post is from outside the
     team, with how long.
   - **Needs a person:** requests to approve, posts that may need
     moderation (offer `community-moderation`).
4. **Deliver** to the person, or to the owner's inbox:

   ```sh
   baack work notify --recipient <owner identity> --text "<digest>" <environment>
   ```

   Show the plan's recipient and text, then apply.

## Report

The digest, and where it was delivered.
