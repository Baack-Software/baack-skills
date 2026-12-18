---
name: ops-forms
description: "Check that a site's forms create leads in Baack tagged with the page they came from: compares recent website leads with the pages that have forms, and reports forms sending no leads or leads with no page. Writes nothing. Use when someone asks \"are our forms working?\", \"where do our leads come from?\" or \"is the contact form reaching Baack?\". Not for triaging or converting leads (the CRM skills), or for changing the site's code."
---

# Check forms reach Baack

Read the `baack` skill first. This skill reads and reports; it changes
nothing, in Baack or in the site's code.

## Contract

- **Reads:** recent leads from the website (`list-leads --source WEBSITE`),
  pages (`list-pages`, `get-page`); the pages with forms, from the person
  or the site's code.
- **Writes:** nothing.
- **Never:** submits a test form or creates a test lead without the person
  asking; edits the site's code; puts leads' contact details in the report.

## Steps

1. **Which pages have forms.** Baack can't see the site's forms. If the
   session is in the site's repository, find the forms in its code and the
   page each is on, and how each sends to Baack (the endpoint, and whether
   it passes the page). Otherwise ask the person for the list of pages with
   forms.
2. **Recent leads:** `baack crm list-leads --source WEBSITE --since <date>
   <environment>`, over the last 30 days unless the person says otherwise.
   Note the page each lead is linked to.
3. **Compare.** For each form page: how many leads came from it. Then:
   - form pages with no leads in the period: the form may not be sending;
   - leads with no page: the form isn't passing which page it's on;
   - leads from pages not on the list: a form nobody mentioned.
4. **Report** a table per form page (page, leads, last lead), then the three
   lists above, with what to check for each (the form's code, its
   configuration, a test submission the person makes). Counts and pages
   only: no lead's name, email or message.
