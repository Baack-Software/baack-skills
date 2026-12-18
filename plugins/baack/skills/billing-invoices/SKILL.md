---
name: billing-invoices
description: Draft an invoice in Baack from a won deal or from lines the person gives, and report what's owed, what's paid and what's late. The invoice is saved as a DRAFT that a person reviews and sends in Baack; nothing is sent. Use when someone asks to "invoice the Acme deal", "raise an invoice for…", "what's outstanding?", "who owes us?" or "show me invoice INV-042". Not for chasing late payers (billing-chase), finding won deals that were never invoiced (billing-gaps), or authorising, voiding, sending or recording payments, which stay with a person.
---

# Invoices

Read the `baack` skill first. Invoices go to customers, so you only ever
draft: a person reviews the invoice in Baack, then issues and sends it.

## Contract

- **Reads:** invoices, their lines and payments (`list-invoices`,
  `get-invoice`); deals and their contacts (`get-deal`, `list-deals`).
- **Writes:** a new invoice in `DRAFT` status and its lines
  (`draft-invoice`), once the person agrees the plan.
- **Never:** sends an invoice, or sets a status past `DRAFT` (authorising,
  voiding, marking paid); records or changes a payment; changes an invoice
  that isn't a draft; invents a price, a quantity or a tax rate.

## Report what's owed

1. **Read** `baack billing list-invoices <environment>`, with `--overdue`,
   `--company`, `--status` or `--since` when the person narrows it.
2. **Show** a short table, most overdue first: number, who it's for, total,
   paid, owed, due date, days overdue. Then what's owed in all, and how much
   of it is overdue, by currency.
3. For one invoice, `baack billing get-invoice --invoice <urn> <environment>`
   shows its lines and payments, and `checks` says when they don't add up.
   Say so plainly; don't correct it yourself.

## Draft an invoice from a won deal

1. **Which deal.** Find it (`baack crm get-deal`, or `list-deals`). It must
   be `WON`. If more than one matches, show them and ask.
2. **Already invoiced?** `baack billing list-invoices --deal <deal urn>
   <environment>`. If it has invoices, show them and ask whether this is a
   further one (a stage payment) or a duplicate.
3. **What goes on it.** By default, one line: the deal's title and value, to
   the deal's first contact company and person. Ask the person for the due
   date, and whether the value excludes tax (`EXCLUSIVE`, the default),
   includes it (`INCLUSIVE`) or has none (`NO_TAX`). For several lines, write
   an input file:

   ```json
   {
     "deal": "<deal urn>",
     "currency": "GBP",
     "dueDate": "2027-01-31",
     "lineItemTax": "EXCLUSIVE",
     "lines": [
       { "description": "Website design", "quantity": 1, "unitPrice": 3600, "taxability": "TAXABLE", "taxName": "VAT" },
       { "description": "Hosting, first year", "quantity": 12, "unitPrice": 100, "taxability": "TAXABLE", "taxName": "VAT" }
     ]
   }
   ```

   Prices and quantities come from the deal or the person, never from you.
4. **Plan** `baack billing draft-invoice --deal <urn> --due <date>
   <environment>` (or `--input <file>`). Show who it's to, each line, the
   totals it expects and its warnings, in words the person can check.
5. **Apply** with the same arguments and `--apply <planId>` once they agree.
   It reads the invoice back: if `checks` isn't empty (totals differ, a line
   is missing), show them.
6. **Stopped part way?** The error names the draft it made. Plan again with
   `--invoice <that urn>` and the same lines: only the missing lines are
   added. Don't start a second invoice.

Without a deal, the same input file with `company` (or `contact`) instead of
`deal` drafts an invoice from the person's lines.

## Report

Say the draft's URN, who it's to, its lines and total, and what's left for a
person: review the draft in Baack, link it to the deal if they want it shown
there (the API can't), then issue and send it.
