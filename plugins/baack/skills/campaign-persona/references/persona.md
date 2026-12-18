# A persona's items

One entity, `/personas/<audience>`, in the company's main language, variant
`default`, never published. Other skills read it by these names, so keep them.

| Item | Type | Holds |
| --- | --- | --- |
| `persona_name` | text | "Independent veterinary practices, UK" |
| `persona_summary` | markdown | Three or four sentences: who they are and what they need |
| `who` | markdown | Size, structure, buyers' and users' job titles, regions, tools in use, how they buy |
| `problem_title:n` | text | One problem, in their words |
| `problem_body:n` | markdown | What it costs them and when it bites |
| `problem_evidence:n` | markdown | Sources, or "Assumption" with why |
| `term:n` | text | A word or phrase they use ("client compliance", not "customer retention") |
| `term_meaning:n` | text | What they mean by it |
| `term_evidence:n` | markdown | Where it was seen |
| `objection:n` | text | Why they might not get in touch |
| `objection_evidence:n` | markdown | Sources, or "Assumption" |
| `gaps` | markdown | Questions only the company can answer |
| `sources` | markdown | Every source: title, publisher, URL, date read |
| `research_note` | text | How it was researched: web, Clay (counts only), the person; and the date |

Sort orders start at 0 and keep fields of one entry together:
`problem_title:2`, `problem_body:2` and `problem_evidence:2` are one problem.

## Evidence

- A source is a page anyone can open again: title, publisher, URL and the
  date you read it. A Clay finding is a count or distribution ("62% have
  1 to 3 sites, from 480 practices"), never a record.
- "The person, <date>" is evidence for what they told you.
- Anything else is "Assumption: <why it seems likely>".

## Before saving

- No real person's name, email, phone or employer anywhere.
- No named company presented as a customer or a prospect.
- Every problem, term and objection has evidence or says "Assumption".
