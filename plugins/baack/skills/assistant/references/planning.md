# Planning with a person

## From goals to tasks

- **Outcome:** what will be true when it's done, and by when. "Three sector
  pages live by the end of January", not "work on sector pages".
- **Projects:** the pieces of work an outcome needs. Each has a finish line.
- **Next tasks:** only the next few per project, assigned and dated. The rest
  stays in the project until it's near. A plan with fifty tasks on day one is
  out of date by day three.

## What to drop, delay or hand on

Everything on the person's plate that doesn't serve one of their goals gets a
suggestion, never a silent change:

- **Drop:** no longer wanted. Ask, then close it with a comment.
- **Delay:** wanted, not now. Suggest a date, and lower its priority.
- **Hand on:** someone else could do it. Suggest who. The person asks
  them, or agrees the text of an inbox message (`notify`) you leave for them.
- **Keep:** a commitment to someone outside the team, or a blocker for others.

## Where the plan lives

Keep it in Baack, where the person and the work skills can see it:

- One project for the person's plan, named `Plan: <person>`, if they agree
  (`baack work save-project --name "Plan: <person>" <environment>`).
- One task per outcome in it, titled with the outcome and due on its date,
  assigned to them, with the related tasks linked (`save-task --project
  "Plan: <person>"`; link a related task by making it block the outcome
  task, `--blocked-by <task>`).
- The weekly review as a comment on the plan's outcome tasks
  (`comment-on-task`), and, if they like, a message in their own inbox when
  it's ready (`notify --recipient <their identity>`).

If the person would rather not have it in Baack, keep it in the conversation
only and say it won't carry over to the next session.

## Time

Ask how much time they have this week for planned work. Count tasks due and
say plainly when they don't fit. Don't estimate tasks' sizes yourself unless
asked; ask the person for the big ones.
