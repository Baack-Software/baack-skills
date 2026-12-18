---
name: billing-gaps
description: "Find billing gaps in Baack: won deals with no invoice, deals invoiced for a different amount, and invoices whose payments don't add up. Reads only, and reports. Use when someone asks \"have we invoiced everything we won?\", \"what's not been billed?\" or \"do the payments match?\". Not for drafting the missing invoices (billing-invoices) or chasing late payers (billing-chase)."
---

# Billing gaps

Read the `baack` skill first. This skill reads and reports; it changes
nothing.

## Contract

- **Reads:** won deals (`list-deals --outcome WON`, `get-deal`), invoices,
  their lines and payments (`list-invoices`, `get-invoice`).
- **Writes:** nothing.
- **Never:** drafts, changes or voids an invoice; records a payment; decides
  a gap is a mistake: it shows it, and a person decides.

## Steps

1. **Won deals.** `baack crm list-deals --outcome WON <environment>`, with
   `--since` if the person gives a period.
2. **Invoices per deal.** For each, `baack billing list-invoices --deal
   <urn> <environment>`. A deal with none is a gap. Invoices aren't always
   linked to their deal, so also look for invoices to the deal's company
   since it closed (`list-invoices --company <company urn> --since <date>`):
   list those as "maybe invoiced", not as gaps.
3. **Amounts.** For deals with invoices, compare the deal's value with the
   invoices' totals in the same currency, leaving out voided ones. Say where
   they differ, and by how much.
4. **Payments.** For invoices in the period, `baack billing get-invoice
   --invoice <urn> <environment>`: its `checks` say when the payments don't
   add up to what's marked paid, when it's marked fully paid but short, or
   when the lines don't match the subtotal.
5. **Report** short lists: won deals with no invoice (deal, company, value,
   closed), maybe invoiced, invoiced for a different amount, and invoices
   whose payments don't add up. End with what to do next: `billing-invoices`
   to draft the missing ones; a person in Baack to check the payments.
