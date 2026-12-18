---
name: ops-usage
description: "Report a company's Baack usage: storage, CDN traffic, API calls and seats over recent days with their trends, unused seats, and the heaviest pages and images. Reads only. Use when someone asks \"how much are we using?\", \"why is our bill up?\", \"are we near our limits?\", \"which images are heaviest?\" or \"do we use all our seats?\". Not for changing plans, seats, users or permissions, which stay with a person, and not for compressing or replacing images (content-edit)."
---

# Usage

Read the `baack` skill first. This skill reads and reports; it changes
nothing.

## Contract

- **Reads:** usage stats (`get-usage`), page weight (`page-weight`), pages
  (`list-pages`).
- **Writes:** nothing.
- **Never:** removes users or seats, changes plans, permissions, roles or
  API clients; deletes or replaces images.

## Steps

1. **Usage:** `baack ops get-usage --days 30 <environment>` (or the period the
   person asks for). Each of `storage`, `cdn`, `api` and `seats` has its
   series, each with the first and latest value, the change, the total, and
   the trend (`up`, `down`, `flat`).
   - Storage and seats are levels: read the latest value.
   - CDN traffic and API calls are flows: read the total.
   - If one has an `error`, say it couldn't be read (often the API client
     lacks the permission), and go on with the rest.
2. **Seats.** Compare seats used with seats available when the stats give
   both. Unused seats are worth a look; who to remove is the person's call.
3. **Heavy assets:** `baack content page-weight <environment>` for the
   heaviest pages and the images that make them heavy. List the top five
   with their size.
4. **Report**, numbers first: storage now and its change, CDN traffic and
   API calls in the period and their trend, seats used of available, the
   heaviest pages and images. Then what's worth doing (smaller images, fewer
   seats, a look at what's driving API calls), and who does it.

The stats' units aren't documented: say the numbers as given, and a unit
only when the series' label names one.
