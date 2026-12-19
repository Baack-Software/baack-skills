# Baack skills

Skills for running digital experiences on [Baack](https://www.baack.co) from
a chat or an agent: [content management](https://www.baack.co/docs/concepts/content-entities) and campaigns,
tasks and projects, [CRM](https://www.baack.co/docs/concepts/customer-relationship-management), communities,
invoices and operations. Claude plans and drafts; people approve, publish and
send.

Status: **beta** (0.2.0). Start with a test company and an API client
without `CONTENT_PUBLISH`. Known problem: Baack's API can save a task comment
without linking it to its task, so reminders and reasons left as comments may
not appear. The tools say when that happens.

## Install

1. Install the `baack` command (Node 22.18 or later):

   ```sh
   npm install -g @baack-software/baack-tools
   ```

   Or build it from this repository:

   ```sh
   git clone https://github.com/Baack-Software/baack-skills.git
   cd baack-skills/tools
   npm install
   npm run build
   npm link
   ```

2. Add the plugin, in Claude Code. Run these one at a time: pasting both
   together gives the marketplace prompt an invalid source.

   ```
   /plugin marketplace add Baack-Software/baack-skills
   ```

   ```
   /plugin install baack@baack-skills
   ```

3. Save an API client's token, in your own terminal:
   `baack setup --profile staging`. It asks for the token without showing it,
   and saves it where only you can read it. The skills never see it.
4. Ask for something, or start with `/baack`.

## What you can ask for

| Area | For example |
| --- | --- |
| Campaigns | "We want to target independent vets. Plan the persona and draft a landing page." |
| Content | "Our price is going up to £45: draft the change everywhere it appears." "Which links are broken?" |
| Work | "What should I do this week?" "The launch slipped by a week: what else moves?" |
| Customers and sales | "Which leads need a follow-up this week?" "Prepare me for a call with Acme." |
| Communities | "Which threads haven't we answered?" |
| Invoices | "Draft an invoice from the deal we just won." "What's overdue?" |
| Operations | "Give me the weekly review." |

You don't need to name a skill: `baack` picks the right one.

## Skills

### Start here

| Skill | What it does |
| --- | --- |
| [`baack`](plugins/baack/skills/baack/SKILL.md) | Finds the right skill, explains Baack's terms and holds the rules the others follow |
| [`assistant`](plugins/baack/skills/assistant/SKILL.md) | Plans your own work: goals, this week, and what to drop |

### Content management

Pages are [content entities](https://www.baack.co/docs/concepts/content-entities): typed items such as text, prices and images, kept apart from the page's layout. Every save is a [new version, and a draft until it's published](https://www.baack.co/docs/concepts/versions), and each [language and variant](https://www.baack.co/docs/concepts/languages-variants) is published on its own. See also Baack's [headless CMS with in-page editing](https://www.baack.co/solutions/content-management).

| Skill | What it does |
| --- | --- |
| [`content-create`](plugins/baack/skills/content-create/SKILL.md) | Creates a page from an existing page's structure |
| [`content-edit`](plugins/baack/skills/content-edit/SKILL.md) | Changes copy on an existing page |
| [`content-writing`](plugins/baack/skills/content-writing/SKILL.md) | Writes or rewrites copy in your company's voice |
| [`content-review`](plugins/baack/skills/content-review/SKILL.md) | Checks copy as its reader would |
| [`content-approval`](plugins/baack/skills/content-approval/SKILL.md) | Hands a draft to a publisher as a review task |
| [`content-translate`](plugins/baack/skills/content-translate/SKILL.md) | Translates a page, and finds missing or out-of-date translations |
| [`content-owner-review`](plugins/baack/skills/content-owner-review/SKILL.md) | Reviews many pages and sends findings to their owners |
| [`content-drafts-waiting`](plugins/baack/skills/content-drafts-waiting/SKILL.md) | Lists drafts waiting to be published, and chases them |
| [`content-links`](plugins/baack/skills/content-links/SKILL.md) | Finds and fixes broken or redirected links |
| [`content-environments`](plugins/baack/skills/content-environments/SKILL.md) | Compares and syncs staging and production |
| [`content-page-weight`](plugins/baack/skills/content-page-weight/SKILL.md) | Finds heavy images and makes them lighter |
| [`content-seo`](plugins/baack/skills/content-seo/SKILL.md) | Reviews pages against your keyword priorities |
| [`content-fact-check`](plugins/baack/skills/content-fact-check/SKILL.md) | Checks the facts pages state against sources |
| [`content-freshness`](plugins/baack/skills/content-freshness/SKILL.md) | Finds old dates, prices and retired products |
| [`content-consistency`](plugins/baack/skills/content-consistency/SKILL.md) | Finds one fact stated differently on different pages |
| [`content-lists`](plugins/baack/skills/content-lists/SKILL.md) | Tidies entity lists |
| [`content-accessibility`](plugins/baack/skills/content-accessibility/SKILL.md) | Checks alt text, headings and link text |

### Campaigns

| Skill | What it does |
| --- | --- |
| [`campaign-sector-page`](plugins/baack/skills/campaign-sector-page/SKILL.md) | Goes from a sector to a drafted landing page waiting for approval |
| [`campaign-persona`](plugins/baack/skills/campaign-persona/SKILL.md) | Researches and writes a persona |
| [`campaign-results`](plugins/baack/skills/campaign-results/SKILL.md) | Reports which pages bring leads and deals |
| [`campaign-content-gaps`](plugins/baack/skills/campaign-content-gaps/SKILL.md) | Turns what sales hears into content work |

### Tasks and projects

Reviews, translations and everyday work are [tasks tied to the content they're about](https://www.baack.co/docs/concepts/business). See also [Baack's publishing workflows and tasks](https://www.baack.co/solutions/tasks).

| Skill | What it does |
| --- | --- |
| [`work-tasks`](plugins/baack/skills/work-tasks/SKILL.md) | Finds, adds, assigns and updates tasks |
| [`work-reprioritise`](plugins/baack/skills/work-reprioritise/SKILL.md) | Re-ranks tasks, with a reason for each change |
| [`work-unblock`](plugins/baack/skills/work-unblock/SKILL.md) | Finds what's blocked and what would free it |
| [`work-digest`](plugins/baack/skills/work-digest/SKILL.md) | Summarises a day or week of work |
| [`work-projects`](plugins/baack/skills/work-projects/SKILL.md) | Plans a project as tasks, and sets up workflow stages |
| [`work-replan`](plugins/baack/skills/work-replan/SKILL.md) | Works out the knock-on dates when a task slips |
| [`work-workload`](plugins/baack/skills/work-workload/SKILL.md) | Shows who's overloaded, and rebalances |
| [`work-hygiene`](plugins/baack/skills/work-hygiene/SKILL.md) | Tidies tasks with no owner or date, and duplicates |
| [`work-from-notes`](plugins/baack/skills/work-from-notes/SKILL.md) | Turns meeting notes or an email into tasks |
| [`work-workflow-review`](plugins/baack/skills/work-workflow-review/SKILL.md) | Reviews how workflows are designed and used |

### Customers and sales

People, companies, leads and deals are kept beside your content: see how [customer relationship management](https://www.baack.co/docs/concepts/customer-relationship-management) works in Baack.

| Skill | What it does |
| --- | --- |
| [`crm-contacts`](plugins/baack/skills/crm-contacts/SKILL.md) | Finds, adds and tidies people and companies |
| [`crm-leads`](plugins/baack/skills/crm-leads/SKILL.md) | Sorts, qualifies, closes and converts leads |
| [`crm-deals`](plugins/baack/skills/crm-deals/SKILL.md) | Updates the pipeline and prepares you for calls |
| [`crm-followups`](plugins/baack/skills/crm-followups/SKILL.md) | Makes sure every open deal has a next step |
| [`crm-lead-triage`](plugins/baack/skills/crm-lead-triage/SKILL.md) | Sorts new leads each morning, unattended |
| [`crm-account-brief`](plugins/baack/skills/crm-account-brief/SKILL.md) | Puts a company on one page |
| [`crm-forecast`](plugins/baack/skills/crm-forecast/SKILL.md) | Shows the pipeline by stage, and deals at risk |

### Communities

Groups, discussions and each member's consent: see [community groups and message threads](https://www.baack.co/solutions/communities) in Baack.

| Skill | What it does |
| --- | --- |
| [`community-groups`](plugins/baack/skills/community-groups/SKILL.md) | Manages groups and who belongs to them |
| [`community-threads`](plugins/baack/skills/community-threads/SKILL.md) | Summarises discussions and drafts replies |
| [`community-unanswered`](plugins/baack/skills/community-unanswered/SKILL.md) | Finds threads your team hasn't answered |
| [`community-digest`](plugins/baack/skills/community-digest/SKILL.md) | Summarises a group's activity for its owner |
| [`community-moderation`](plugins/baack/skills/community-moderation/SKILL.md) | Flags posts for a person to review |

### Invoices

Invoices and payments belong to a [customer company and its deals](https://www.baack.co/docs/concepts/customer-relationship-management).

| Skill | What it does |
| --- | --- |
| [`billing-invoices`](plugins/baack/skills/billing-invoices/SKILL.md) | Drafts an invoice from a won deal, and shows what's owed |
| [`billing-chase`](plugins/baack/skills/billing-chase/SKILL.md) | Follows up overdue invoices |
| [`billing-gaps`](plugins/baack/skills/billing-gaps/SKILL.md) | Finds won deals with no invoice, and payments that don't add up |

### Operations

| Skill | What it does |
| --- | --- |
| [`ops-weekly-review`](plugins/baack/skills/ops-weekly-review/SKILL.md) | Reports on content, pipeline, tasks and invoices each week |
| [`ops-launch`](plugins/baack/skills/ops-launch/SKILL.md) | Plans a product or campaign launch |
| [`ops-fact-change`](plugins/baack/skills/ops-fact-change/SKILL.md) | Changes a price, address or name everywhere it appears |
| [`ops-handover`](plugins/baack/skills/ops-handover/SKILL.md) | Hands over someone's work when they leave or are away |
| [`ops-forms`](plugins/baack/skills/ops-forms/SKILL.md) | Checks a site's forms create leads |
| [`ops-usage`](plugins/baack/skills/ops-usage/SKILL.md) | Reports storage, traffic and seat usage |

## What the skills won't do

- **Publish** on their own. Changes to a live page are saved as drafts, and a publisher
  [reviews and publishes the changes](https://www.baack.co/docs/guides/review-and-publish) in
  Baack. An item *added* to a published page is live at
  once, so the tools refuse it unless someone allowed to publish says yes.
  The one tool that can publish is the sync between environments, with
  `--publish`, once a publisher has agreed to its plan.
- **Delete** anything, or change permissions, API clients or tokens.
- **Send an invoice.** Invoices stop at `DRAFT`.
- **Write without a plan.** Every write shows what would change first, and is
  applied only with that plan's ID. It's refused if anything changed since.

When an item already has a draft waiting, a change is saved as a new draft on
top of it, and the plan says so. Publishing takes the newest; the
earlier one stays in the item's history.

These rules are in the skills and the command. Your API client's
[roles and permissions](https://www.baack.co/docs/concepts/permissions) are the only hard limit, so give it no
more than the work needs.

## Environments

Set up one environment per company, such as staging and production:
`baack setup --profile staging`, `baack setup --profile production`. An env
file such as `.env.staging`, holding `BAACK_API_URL` and `BAACK_API_TOKEN`,
works too; keep it out of git. At the start of a session the `baack` skill
lists them and asks which to use. Say "switch to production" to change.

## Other agents

The skills are plain Markdown and reach Baack only through the `baack`
command, so any agent with a shell can use them, such as one built on the
Claude Agent SDK or a job in CI. claude.ai has no shell, so they don't run
there yet.

## Layout

| Path | What it is |
| --- | --- |
| `plugins/baack/` | The `baack` plugin and its skills |
| `tools/` | The `baack` command the skills run ([README](tools/README.md)) |
| `.claude-plugin/marketplace.json` | The marketplace, listing the plugin |

To try the plugin from a clone, without installing it:
`claude --plugin-dir plugins/baack`.

## Learn more about Baack

- [How Baack works, in plain English](https://www.baack.co/docs/concepts)
- [How Baack fits a growing business](https://www.baack.co/docs/concepts/business)
- [SEO for a headless CMS](https://www.baack.co/docs/guides/headless-cms-seo)
- [Baack documentation and API reference](https://www.baack.co/docs)

## Problems and ideas

Open an issue. Releases are copied here from our development repository, so a
change made only here would be overwritten by the next one. Never put a token
or customer data in an issue.

## Licence

[MIT](LICENSE)
