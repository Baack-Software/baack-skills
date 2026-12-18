---
name: billing-chase
description: Find overdue invoices in Baack and create a follow-up task for each, with a reminder drafted in the task for a person to send. Sends nothing. Use when someone asks to "chase late payers", "follow up overdue invoices" or "who hasn't paid?" and wants to act on it. Not for drafting invoices or a report of what's owed (billing-invoices), or for won deals never invoiced (billing-gaps).
---

# Chase overdue invoices

Read the `baack` skill first. A reminder reaches a customer, so you draft it
and a person sends it. The tasks you create are internal.

## Contract

- **Reads:** overdue invoices (`list-invoices --overdue`, `get-invoice`), the
  company and contact each is for, open tasks (`list-tasks`).
- **Writes:** one follow-up task per overdue invoice (`save-task`), with the
  drafted reminder in its description, once the person agrees.
- **Never:** sends a reminder, email or message; changes an invoice or
  records a payment; threatens charges or legal action the person hasn't
  given you; puts more of the customer's details in a task than it needs.

## Steps

1. **Find** `baack billing list-invoices --overdue <environment>`. Show them,
   most overdue first: number, who, owed, due, days overdue.
2. **Check** each with `baack billing get-invoice --invoice <urn>
   <environment>`. Leave out any whose `checks` suggest a payment not yet
   recorded, and say so: a person checks those first.
3. **Existing follow-ups.** `baack work list-tasks --link-company <recipient
   company urn> <environment>`, then look for the invoice number in each
   task's title and description: if an open task already chases it, say so
   and don't add another.
4. **Draft the reminder** for each, short and polite: invoice number, amount
   owed, the due date, how to pay, and who to contact if it's already paid.
   Firmer for long overdue ones only if the person asks. Ask who sends them
   and by when.
5. **Plan** one `baack work save-task` per invoice: title "Chase invoice
   <number> (<company>)", the assignee and due date the person gives, linked
   to the company (`--link-company`), and in the description "Draft reminder,
   to send:" followed by the text. Show them all as one list; apply once
   agreed.
6. **Report** the tasks created, who has them, and the total owed they
   cover. Say that nothing was sent: whoever has each task sends the
   reminder themselves, then marks the task done.
