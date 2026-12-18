/**
 * Plan, then apply, with the same arguments (safety rule 2). A plan writes nothing and carries a `planId`: a hash of
 * the tool, its arguments, the API, the planned changes and the state they were planned from (every item's live and
 * latest version). Apply plans again and goes ahead only if the `planId` is the same, so it refuses when the arguments
 * or the content have changed since. Nothing is stored: a plan stays valid until the content it was made from changes.
 */

import { createHash } from 'node:crypto';
import { BaackMcpError } from './errors.ts';

export interface PlanBase {
  planId: string;
  tool: string;
  /** Why applying this plan would be refused. Apply refuses while there are any. */
  blocked: string[];
  /** What to check before applying: the plan can go ahead, but read these first. */
  warnings: string[];
}

export interface PlanInput {
  tool: string;
  args: unknown;
  apiUrl: string;
  /** The planned changes, as the plan answers them (without planId). */
  changes: unknown;
  /** The state the plan was made from (`fingerprint`). */
  state: unknown;
}

export function planIdOf(input: PlanInput): string {
  return createHash('sha256').update(canonical(input)).digest('hex').slice(0, 32);
}

/** Checks a plan made again at apply time against the planId the caller had, and that nothing blocks it. */
export function checkApply<P extends PlanBase>(plan: P, planId: string | undefined): P {
  if (!planId) {
    throw new BaackMcpError('PLAN_REQUIRED', 'Apply needs the planId from a plan made with the same arguments: plan first.', {
      plan,
    });
  }
  if (plan.planId !== planId) {
    throw new BaackMcpError(
      'PLAN_CHANGED',
      'The arguments or the content changed since that plan, so nothing was written. Review this plan and apply its planId.',
      { plan },
    );
  }
  if (plan.blocked.length > 0) {
    throw new BaackMcpError('PLAN_BLOCKED', `Nothing was written: ${plan.blocked.join(' ')}`, { plan });
  }
  return plan;
}

/** JSON with object keys sorted and undefined left out, so equal values hash the same. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) => {
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
      return Object.fromEntries(
        Object.entries(inner as Record<string, unknown>)
          .filter(([, v]) => v !== undefined)
          .sort(([a], [b]) => a.localeCompare(b)),
      );
    }
    return inner;
  });
}
