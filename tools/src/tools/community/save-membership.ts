/**
 * `baack community save-membership`: invites someone to a group, or changes a membership's status or notification
 * preferences.
 *
 * Consent is never assumed. A new member is invited (`BY_MEMBER_WITH_CONSENT`, `PENDING_ACCEPTANCE`) and joins when
 * they accept. Adding someone `BY_OWNER_WITHOUT_CONSENT` is refused unless `--without-consent` is given, and then the
 * plan warns. An opt-out (`UNSUBSCRIBED`) is never reversed, and a member's own block (`BLOCKED_BY_MEMBER`) is never
 * changed. A membership for someone outside the team reaches them, so apply needs `--confirm-outward`.
 */

import { Endpoint } from '@baack-software/baack-ts-client';
import { BaackMcpError } from '../../core/errors.ts';
import { checked, flag, need, oneOf, plan, write } from '../support.ts';
import type { Tool } from '../types.ts';
import { identityUrn } from '../work/common.ts';
import { MEMBERSHIP_STATUSES, SUBSCRIPTION, Team, findGroup, memberships, type MembershipRecord } from './common.ts';

const CHANNELS = [
  { option: 'in-app-notification', field: 'inAppNotification', label: 'in-app' },
  { option: 'email-notification', field: 'emailNotification', label: 'email' },
  { option: 'sms-notification', field: 'smsNotification', label: 'SMS' },
] as const;

export const saveMembership: Tool = {
  name: 'save-membership',
  area: 'community',
  summary: "Invites someone to a group, or changes a membership's status or preferences; never assumes consent or reverses an opt-out",
  write: true,
  options: {
    group: { type: 'string', help: 'The group (URN or name)' },
    identity: { type: 'string', help: 'The person (identity URN)' },
    status: { type: 'string', help: `${MEMBERSHIP_STATUSES.join(', ')}. New members: PENDING_ACCEPTANCE (an invitation)` },
    'without-consent': { type: 'boolean', help: 'Add them as ACTIVE without their consent (BY_OWNER_WITHOUT_CONSENT). Warned' },
    'in-app-notification': { type: 'string', help: 'SUBSCRIBED or UNSUBSCRIBED' },
    'email-notification': { type: 'string', help: 'SUBSCRIBED or UNSUBSCRIBED' },
    'sms-notification': { type: 'string', help: 'SUBSCRIBED or UNSUBSCRIBED' },
    'confirm-outward': { type: 'boolean', help: 'At apply: confirms a change that reaches someone outside the team' },
  },
  async run(ctx, values, apply) {
    const group = await findGroup(ctx, need(ctx, values, 'group'));
    const identity = await identityUrn(ctx, need(ctx, values, 'identity'), 'identity');
    const status = oneOf(ctx, values, 'status', MEMBERSHIP_STATUSES);
    const withoutConsent = flag(ctx, values, 'without-consent');
    const team = new Team(ctx);
    const who = await team.person({ urn: identity });
    if (!(await team.people.read(identity))) throw new BaackMcpError('NOT_FOUND', `No identity ${identity}.`);
    const existing: MembershipRecord | undefined = (await memberships(ctx, group.urn)).find((m) => m.identity?.urn === identity);
    const warnings: string[] = [];
    const changes: { field: string; before: unknown; after: unknown }[] = [];
    const fields: Record<string, unknown> = {};
    const set = (field: string, before: unknown, after: unknown) => {
      if (before === after) return;
      changes.push({ field, before: before ?? null, after });
      fields[field] = after;
    };

    if (!existing) {
      if (status && !['PENDING_ACCEPTANCE', 'ACTIVE'].includes(status)) {
        throw new BaackMcpError('BAD_ARGUMENT', `A new membership starts as PENDING_ACCEPTANCE (an invitation), or ACTIVE with --without-consent: not ${status}.`);
      }
      if (status === 'ACTIVE' && !withoutConsent) {
        throw new BaackMcpError('CONSENT_REQUIRED', `Adding ${who?.label ?? identity} as ACTIVE would add them without their consent. Invite them (PENDING_ACCEPTANCE, the default), or give --without-consent if the person confirms they may be added without it.`);
      }
      const enrollment = withoutConsent ? 'BY_OWNER_WITHOUT_CONSENT' : 'BY_MEMBER_WITH_CONSENT';
      set('enrollment', undefined, enrollment);
      set('status', undefined, status ?? (withoutConsent ? 'ACTIVE' : 'PENDING_ACCEPTANCE'));
      if (withoutConsent) {
        warnings.push(`WITHOUT CONSENT: ${who?.label ?? identity} is added to "${group.name}" as ACTIVE without agreeing to it (BY_OWNER_WITHOUT_CONSENT). Baack records that they didn't consent.`);
      }
      for (const channel of CHANNELS) {
        const wanted = oneOf(ctx, values, channel.option, SUBSCRIPTION) ?? (channel.field === 'inAppNotification' ? 'SUBSCRIBED' : 'UNSUBSCRIBED');
        if (withoutConsent && channel.field !== 'inAppNotification' && wanted === 'SUBSCRIBED') {
          throw new BaackMcpError('CONSENT_REQUIRED', `Without their consent, ${channel.label} notifications stay UNSUBSCRIBED: the member chooses them.`);
        }
        set(channel.field, undefined, wanted);
      }
    } else {
      if (existing.status === 'BLOCKED_BY_MEMBER') {
        throw new BaackMcpError('MEMBER_BLOCKED', `${who?.label ?? identity} blocked "${group.name}" themselves (BLOCKED_BY_MEMBER): their choice is never changed.`);
      }
      if (status && status !== existing.status) {
        if (status === 'BLOCKED_BY_MEMBER') throw new BaackMcpError('BAD_ARGUMENT', 'BLOCKED_BY_MEMBER is set by the member, not for them.');
        if (status === 'PENDING_APPROVAL') throw new BaackMcpError('BAD_ARGUMENT', 'PENDING_APPROVAL is a member asking to join; it is not set for them.');
        if (status === 'ACTIVE' && existing.status === 'PENDING_ACCEPTANCE' && !withoutConsent) {
          throw new BaackMcpError('CONSENT_REQUIRED', `${who?.label ?? identity} hasn't accepted the invitation yet. Making them ACTIVE would add them without consent: wait for them, or give --without-consent if the person confirms.`);
        }
        if (status === 'ACTIVE' && existing.status === 'PENDING_ACCEPTANCE') {
          set('enrollment', existing.enrollment, 'BY_OWNER_WITHOUT_CONSENT');
          warnings.push(`WITHOUT CONSENT: ${who?.label ?? identity} is made ACTIVE before accepting the invitation (BY_OWNER_WITHOUT_CONSENT).`);
        }
        if (status === 'BANNED_BY_OWNER') warnings.push(`Bans ${who?.label ?? identity} from "${group.name}". A person should decide this.`);
        if (existing.status === 'BANNED_BY_OWNER') warnings.push(`Lifts the ban on ${who?.label ?? identity}.`);
        set('status', existing.status, status);
      } else if (withoutConsent) {
        warnings.push('--without-consent changes nothing here.');
      }
      for (const channel of CHANNELS) {
        const wanted = oneOf(ctx, values, channel.option, SUBSCRIPTION);
        if (!wanted) continue;
        const before = existing[channel.field] as string | undefined;
        if (before === 'UNSUBSCRIBED' && wanted === 'SUBSCRIBED') {
          throw new BaackMcpError('OPT_OUT_KEPT', `${who?.label ?? identity} unsubscribed from ${channel.label} notifications. An opt-out is never reversed for them: they change it themselves.`);
        }
        set(channel.field, before, wanted);
      }
    }

    const outward = !who?.team && (!existing || 'status' in fields);
    if (outward) {
      warnings.push(`OUTSIDE THE TEAM: ${who?.label ?? identity} isn't on the team, and this may send them an invitation or a notice. Apply needs --confirm-outward.`);
    }
    if (!existing || fields['status'] === 'ACTIVE') {
      warnings.push(`A group can carry permissions as well as messages: check "${group.name}" isn't used for access before adding members.`);
    }
    const action = !existing ? 'create' : changes.length ? 'update' : 'unchanged';
    const made = plan(
      ctx,
      'save-membership',
      { group: group.urn, identity, status, withoutConsent, channels: CHANNELS.map((c) => oneOf(ctx, values, c.option, SUBSCRIPTION) ?? null) },
      { action, group: { urn: group.urn, name: group.name ?? null }, member: who, membership: existing?.urn ?? null, changes, outward },
      existing ?? null,
      { warnings },
    );
    if (!apply) return made;
    checked(made, apply);
    if (outward && !flag(ctx, values, 'confirm-outward')) {
      throw new BaackMcpError('CONFIRM_OUTWARD_REQUIRED', 'This reaches someone outside the team: apply again with --confirm-outward once the person has agreed.', { plan: made });
    }
    let urn = existing?.urn;
    if (action === 'create') {
      const created = await write(ctx, { tool: 'save-membership', planId: apply, action: 'create', endpoint: Endpoint.GROUP_MEMBERSHIP }, () =>
        ctx.client.create<MembershipRecord>(Endpoint.GROUP_MEMBERSHIP, { group: { urn: group.urn }, identity: { urn: identity }, ...fields }),
      );
      urn = created.urn;
    } else if (action === 'update') {
      const fresh = await ctx.client.read<MembershipRecord>(Endpoint.GROUP_MEMBERSHIP, existing!.urn);
      await write(ctx, { tool: 'save-membership', planId: apply, action: 'update', endpoint: Endpoint.GROUP_MEMBERSHIP, urn: existing!.urn, before: fresh }, () =>
        ctx.client.update(Endpoint.GROUP_MEMBERSHIP, existing!.urn, { ...fresh, ...fields }),
      );
    }
    const after = await ctx.client.read<MembershipRecord>(Endpoint.GROUP_MEMBERSHIP, urn!);
    return {
      applied: true,
      planId: apply,
      action,
      membership: {
        urn: after.urn,
        status: after.status ?? null,
        enrollment: after.enrollment ?? null,
        notifications: { inApp: after.inAppNotification ?? null, email: after.emailNotification ?? null, sms: after.smsNotification ?? null },
      },
      changes,
    };
  },
};
