# The review task

The publisher should be able to review and publish from the task alone,
without asking anyone for context.

## Fields

- **Title:** `Review new page: <path>`, such as
  `Review new page: /sectors/veterinary` (`--title`).
- **Linked to:** the page (`request-approval` links it). Name the persona's
  path in the description.
- **Assignee and due date:** the ones the person gave (`--assignee`, the
  publisher's identity URN, and `--due`).
- **Priority:** the person's choice (`--priority`); leave it out if they
  don't say.
- **Description:** the text below (`--description`). The tool adds what's
  waiting on the page after it.

## Description

```markdown
## What this is
A new, unpublished page for <audience>, modelled on <model page>.
Preview: <preview URL, or how to see the draft in Baack>
Persona: <persona path> (approved by <person>, <date>)

## The message
<the approved positioning: each problem and what the company does about it>

## Where the claims come from
| Claim | Source |
| --- | --- |
| <short claim> | <page path, item name> or <the person, date> |

## Open questions
- <facts only the company has: quotes, figures, prices>
- <problems with no answer on the page>
- <images still from the model page, if any>

## To check before publishing
- Every claim above still holds.
- The open questions are answered or the page is fine without them.
- <if added> The page is in the `<list>` list; it appears on the site once
  published.

Drafted with Claude. Nothing has been published.
```

Keep it short: the table carries the detail. No real person's contact details
in the task, and no token, key or internal address.
