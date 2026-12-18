# Community tools

```sh
baack community <tool> [options] <environment>
```

| Tool | Does | Writes |
| --- | --- | --- |
| `list-groups` | Groups with members by status, how many active members are outside the team, and threads | Nothing |
| `list-members` | A group's memberships: status, how they joined, notification preferences; who unsubscribed and who joined without consent | Nothing |
| `save-membership` | Invites someone to a group, or changes a membership's status or preferences. Never assumes consent or reverses an opt-out | Group membership |
| `list-threads` | Threads linked to a group, page, task, project or company, with the last post and whether the team replied last | Nothing |
| `get-thread` | A thread's posts in order, who wrote each, and who a post in it reaches | Nothing |
| `post-message` | A post in a thread (or a new thread in a group), or a reply to a post | Thread post (thread) |

Groups and threads reach members and customers, not only the team. **Every
write that reaches someone outside the team says so in the plan's warnings
(`OUTSIDE THE TEAM`) and needs `--confirm-outward` at apply as well as the
planId.** The person approves the exact text and who it reaches first.

**The team** means identities that belong to the token's company. Anyone
else, or an identity that can't be read, counts as outside.

## Values

- **Membership status:** `PENDING_ACCEPTANCE` (invited), `PENDING_APPROVAL`
  (asked to join), `ACTIVE`, `BLOCKED_BY_MEMBER` (they blocked the group),
  `BANNED_BY_OWNER`.
- **Enrollment:** `BY_MEMBER_WITH_CONSENT`, `BY_OWNER_WITHOUT_CONSENT`.
- **Notifications** (in-app, email, SMS): `SUBSCRIBED`, `UNSUBSCRIBED`.
- **Thread purpose:** `GENERAL`, `SUPPORT`, `PROJECT_DISCUSSION`,
  `TASK_DISCUSSION`, `COMPANY_DISCUSSION`, `ENTITY_DISCUSSION` (a page),
  `PAYMENT_INVOICE_DISCUSSION`, and others.

The API tells a group's active members subscribed to in-app notifications
of each post by itself: a post's reach is the group's members.

## list-groups

`[--query <text>]`. Each group: `urn`, `name`, `members` (count by status),
`activeOutsideTeam`, `internal` (no active member outside the team),
`threads`.

## list-members

`--group <urn|name> [--status <status>]`. Answers `members` (identity with
`label` and `team`, `status`, `enrollment`, `notifications`), and
`unsubscribed` (names by channel), `withoutConsent`, `blockedOrBanned`,
`outsideTeam`. Contact details aren't returned.

## save-membership

| Option | Value |
| --- | --- |
| `--group` | URN or name |
| `--identity` | The person's identity URN |
| `--status` | A new status. New members start `PENDING_ACCEPTANCE` |
| `--without-consent` | Add them `ACTIVE` without their consent (`BY_OWNER_WITHOUT_CONSENT`). Only when the person confirms they may be; the plan warns `WITHOUT CONSENT` |
| `--in-app-notification`, `--email-notification`, `--sms-notification` | `SUBSCRIBED` or `UNSUBSCRIBED` |
| `--confirm-outward` | At apply, for someone outside the team |

Refused: making someone `ACTIVE` who hasn't accepted (`CONSENT_REQUIRED`)
without `--without-consent`; email or SMS `SUBSCRIBED` for someone added
without consent; turning an `UNSUBSCRIBED` channel back on (`OPT_OUT_KEPT`:
they do it themselves); any change to a member who blocked the group
(`MEMBER_BLOCKED`); setting `BLOCKED_BY_MEMBER` or `PENDING_APPROVAL`.
Approving a request (`PENDING_APPROVAL` to `ACTIVE`) and honouring an
opt-out are fine. A ban is warned. New invitations default to in-app
subscribed, email and SMS unsubscribed. A group can also carry permissions:
the plan says to check before adding members.

## list-threads

| Option | Value |
| --- | --- |
| `--group` | Threads in this group |
| `--page` | About this page (path or URN) |
| `--task` | About this task (URN) |
| `--project`, `--company` | About this project or company (URN) |
| `--unanswered` | Only threads whose last post is from outside the team |
| `--limit` | Default 100 |

Each thread: `urn`, `name`, `purpose`, `group`, `links`, `posts` (count),
`lastPost` (at, by with `team`, excerpt), `teamRepliedLast`. Newest
activity first; `waitingOnTeam` counts threads the team hasn't answered.
Threads are found through groups, so without `--group` every group is read.

## get-thread

`--thread <urn>`: the thread as above, `reach` (`activeMembers`,
`notifiedInApp`, `outsideTeam` names, `internal`), and `posts` in order, each
with `at`, `by` (label, team), `replyTo` and `text`.

## post-message

| Option | Value |
| --- | --- |
| `--thread` | The thread's URN |
| `--group`, `--name` | Instead: start a thread called this in the group |
| `--text` | The exact post |
| `--reply-to` | A post in the thread to reply to |
| `--confirm-outward` | At apply, when the group has active members outside the team |

The author is the token's identity. The plan shows the group, whether it's
internal, the text, the post replied to, and `reach`. Text already posted by
you in the thread isn't posted again. Never post without the person's yes to
the exact text.
