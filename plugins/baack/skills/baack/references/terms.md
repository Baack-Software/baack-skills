# Baack's terms

- **Entity**: a unit of content, such as a page (`/sectors/veterinary`) or a
  shared block (`/footer`). Found by **name** (its path), **language**
  (`en-GB`) and **variant** (`default`). Baack stores names under the company
  (`/<company urn>/content/sectors/veterinary`); the tools take and return the
  short form.
- **Item**: one typed value in an entity: text, markdown, link, image,
  boolean, number, money, date-time, place or JSON. Found by **name** and
  **sort order**. A name with sort orders 0, 1, 2 is a list:
  `problem_title:0`, `problem_title:1`.
- **Names follow purpose**, never markup or layout: `problem_title:0`,
  `hero_title`, `meta_description`; never `card_3_heading` or `h2_bold`.
  Fields of the same entry share a sort order (`problem_title:1` and
  `problem_body:1`).
- **Entity list**: a named, ordered list of entities, such as `sectors`. A
  site reads it to know which pages exist and in what order.
- **Status**: an entity is `DRAFT_UNPUBLISHED` until a publisher publishes
  it, then `PUBLISHED`. Production sites show published entities only.
- **Versions**: every save of an item is a new version. On a published
  entity, a save is a **draft** until the entity is published again; the
  live value stays as it was. Nothing is lost: earlier versions stay in
  history.
- **Live at once**: an item *added* to an already published entity is live
  straight away, not a draft. The tools refuse it without `--allow-live`,
  which needs a yes from someone allowed to publish.
- **Task**: a piece of work for a person, with a title, description,
  assignee, priority, due date, status, and links to entities, people and
  companies. A publisher's review is a task.
- **Persona**: in these skills, an internal entity (`/personas/<audience>`)
  describing an audience, never published.
- **Preview**: a site's preview deployment, behind a login, that shows
  drafts at their real URLs. Production never does.
