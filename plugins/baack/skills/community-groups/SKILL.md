---
name: community-groups
description: "Look after Baack groups and who belongs to them: list groups and members, invite people, approve requests to join, and record opt-outs, always respecting consent and never reversing an opt-out. Use when someone asks \"who's in the customers group?\", \"invite Sam to the partners group\", \"approve the pending members\", \"who has unsubscribed?\" or \"take Casey off the emails\". Not for messages in a group's threads (community-threads), moderating posts (community-moderation), or permissions and roles, which stay with a person."
---

# Groups

Read the `baack` skill first, and `baack/references/tools-community.md`.
Groups hold members and customers, not only the team: a membership change
can reach the person, so you draft and the person confirms.

## Contract

- **Reads:** groups, memberships with status, enrollment and notification
  preferences (`list-groups`, `list-members`).
- **Writes**, once the person confirms: invitations, approvals, status and
  preference changes (`save-membership`).
- **Never:** adds anyone without consent unless the person explicitly says
  so (`--without-consent`, and the plan's warning read back to them);
  turns an opt-out back on; changes a member's own block; uses a group to
  give someone access (groups can carry permissions: that stays with a
  person); deletes a membership.

## See who's in a group

```sh
baack community list-groups <environment>
baack community list-members --group "Customers" <environment>
```

Show members as a table: name, on the team or not, status, how they joined,
in-app / email / SMS. Then who has unsubscribed from which channel, who was
added without consent, and who is blocked or banned. Contact details aren't
shown: get them through `crm-contacts` only if the job needs them.

## Invite someone

1. **Who and which group.** Find their identity (`baack crm find-contacts`)
   and the group. If they're already a member, say their status.
2. **Plan** an invitation (they join when they accept):

   ```sh
   baack community save-membership --group "Partners" --identity <identity> <environment>
   ```

   New invitations are in-app subscribed, email and SMS unsubscribed: the
   member chooses. If the plan says `OUTSIDE THE TEAM`, tell the person this
   may send the invitation to them.
3. **Apply** once confirmed: `--apply <planId>`, and `--confirm-outward`
   when the plan said `OUTSIDE THE TEAM`.

**Without consent.** If the person insists someone is added straight away
(`ACTIVE`) without accepting, say that Baack records it as
`BY_OWNER_WITHOUT_CONSENT` and that it should be rare (an employee to a staff
group, say), then plan with `--without-consent`. Email and SMS stay
unsubscribed. Never for imported contacts or customers.

## Other changes

- **Approve a request to join** (`PENDING_APPROVAL`): `--status ACTIVE`.
- **Record an opt-out** they asked for: `--email-notification UNSUBSCRIBED`
  (or in-app, SMS). Opting back in is theirs to do: the tool refuses.
- **Ban** (`--status BANNED_BY_OWNER`): a person's decision; the plan warns.
  Offer `community-moderation` first.
- **A member who blocked the group** (`BLOCKED_BY_MEMBER`) can't be changed.

## Report

Each membership changed (who, group, before and after), what may have been
sent to them, and what's left for a person.
