# Billing tools

```sh
baack billing <tool> [options] <environment>
```

| Tool | Does | Writes |
| --- | --- | --- |
| `list-invoices` | Invoices with number, who it's for, total, paid, owed, due date and days overdue; what's owed in all and overdue, by currency | Nothing |
| `get-invoice` | One invoice with its lines and payments (remittances), and `checks` when they don't add up | Nothing |
| `draft-invoice` | A new invoice in `DRAFT` status and its lines, from lines given or a won deal; reads it back and compares totals | Invoice, invoice lines (plan, then `--apply`) |

Invoices go to customers only when sent, and these tools never send: a
person reviews a draft in Baack, then issues and sends it. No tool sets a
status past `DRAFT`, records a payment, or changes an invoice that isn't a
draft.

## list-invoices

| Option | Value |
| --- | --- |
| `--status` | `DRAFT`, `IN_REVIEW`, `AUTHORISED`, `PENDING`, `VOIDED`, `PAID`, `REFUNDED` |
| `--company` | A company's URN, or part of its name: invoices where it's the recipient or remitter |
| `--deal` | A deal's URN: the invoices on that deal |
| `--overdue` | Only invoices past their due date and not fully paid. Drafts, invoices in review, voided, paid and refunded ones are never overdue |
| `--since` | A date: invoices issued (or, if not issued, last changed) on or after it |
| `--limit` | At most this many (default 100) |

Answers `count`, `owed` and `overdueOwed` (per currency, drafts and voided
left out) and `invoices`, each with `urn`, `number` (its first identifier),
`status`, `recipient`, `remitter`, `total`, `paid`, `owed`, `issued`, `due`,
`fullyPaid`, `overdue`, `daysOverdue`. With `--overdue`, most overdue first;
otherwise newest first. Paid is the invoice's own `paid`, or else its received
payments less refunds.

## get-invoice

| Option | Value |
| --- | --- |
| `--invoice` | The invoice's URN |

Answers the invoice as in the list, plus `currency`, `lineItemTax`,
`subTotal`, `tax`, `discount`, `refunded`, `lines` (number, description,
quantity, unit price, taxability, tax name, price, tax) and `remittances`
(direction, status, method, value, received, reference), `linesAddUpTo`,
`remittancesAddUpTo`, and `checks`: the lines don't match the subtotal, the
received payments don't match what's marked paid, or it's marked fully paid
but short. Failed and reversed payments don't count.

## draft-invoice

| Option | Value |
| --- | --- |
| `--deal` | A won deal's URN. Without lines in `--input`: one line, the deal's title and value, to its first contact company and person. A deal that isn't `WON` blocks the plan |
| `--company` | The company the invoice is for (URN). Defaults to the deal's first contact company |
| `--contact` | The person it's for (identity URN). Defaults to the deal's first contact |
| `--currency` | Currency code, such as `GBP`. Defaults to the deal value's currency |
| `--due` | Due date, `2027-01-31`. Defaults to 30 days from today (the plan warns) |
| `--line-item-tax` | `EXCLUSIVE` (prices exclude tax; the default for a deal), `INCLUSIVE`, `NO_TAX` |
| `--invoice` | Continue a draft this tool made that stopped part way: only missing lines are added. A non-draft blocks the plan |

Or as `--input` JSON:

```json
{
  "deal": "<deal urn, optional>",
  "company": "<company urn, optional>",
  "currency": "GBP",
  "dueDate": "2027-01-31",
  "lineItemTax": "EXCLUSIVE",
  "lines": [
    { "description": "Website design", "quantity": 1, "unitPrice": 3600, "taxability": "TAXABLE", "taxName": "VAT" }
  ]
}
```

- `quantity`: a number above 0 (default 1). `unitPrice`: in the currency's
  main unit (3600 is £3,600.00).
- `taxability`: `TAXABLE`, `NON_TAXABLE`, `TAX_EXEMPT`, `PARTIALLY_TAXABLE`,
  `NOT_APPLICABLE`. `taxName` is optional, such as `VAT`.

The plan shows the invoice it creates, who it's to, each line with its price,
and `expected`: what the lines add up to, and the total (with `EXCLUSIVE`,
Baack adds the tax it works out, so the plan gives no total). Warnings: it's a
draft only; the deal already has invoices; the due date or tax treatment was
defaulted; the API has no field linking an invoice to a deal.

Apply creates the invoice, then each line, then reads the invoice back.
`checks` says if it isn't `DRAFT`, a line is missing, or Baack's subtotal
(`EXCLUSIVE`) or total doesn't match the lines. If a line fails, the error
`APPLY_INCOMPLETE` names the draft: plan again with `--invoice <urn>` and the
same lines.
