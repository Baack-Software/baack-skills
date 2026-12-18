/**
 * What the community tools (and `notify`) share: groups, memberships, message threads and their posts, and telling the
 * team from people outside it.
 *
 * **The team** is the identities that belong to the token's company (the identity's `companies` include it). Anyone
 * else, or an identity that can't be read, is treated as outside the team: a post that reaches them needs
 * `--confirm-outward`. This is the tools' own reading of the API: unconfirmed.
 */

import { Endpoint } from '@baack-software/baack-ts-client';
import { BaackMcpError } from '../../core/errors.ts';
import { isUrn } from '../../core/urn.ts';
import { recordsOf } from '../support.ts';
import type { ToolContext } from '../types.ts';
import { People, apiTime, urnsOf, type Ref } from '../work/common.ts';

export const MEMBERSHIP_STATUSES = ['PENDING_ACCEPTANCE', 'PENDING_APPROVAL', 'ACTIVE', 'BLOCKED_BY_MEMBER', 'BANNED_BY_OWNER'] as const;
export const SUBSCRIPTION = ['SUBSCRIBED', 'UNSUBSCRIBED'] as const;

export interface GroupRecord {
  urn: string;
  name?: string | null;
  entity?: Ref | null;
  messageThreads?: Ref[];
  [key: string]: unknown;
}

export interface MembershipRecord {
  urn: string;
  identity?: Ref;
  group?: Ref;
  status?: string;
  enrollment?: string;
  emailNotification?: string;
  smsNotification?: string;
  inAppNotification?: string;
  [key: string]: unknown;
}

export interface PostRecord {
  urn: string;
  content?: string;
  authorIdentity?: Ref | null;
  replyTo?: Ref | null;
  createdTimestamp?: string;
  messageThread?: Ref;
}

export interface ThreadRecord {
  urn: string;
  name?: string | null;
  purpose?: string;
  group?: Ref | null;
  tasks?: Ref[];
  entities?: Ref[];
  projects?: Ref[];
  companies?: Ref[];
  invoices?: Ref[];
  posts?: PostRecord[];
  [key: string]: unknown;
}

/** Who is on the team, read once per identity. */
export class Team {
  readonly people: People;
  private readonly ctx: ToolContext;

  constructor(ctx: ToolContext, people = new People(ctx)) {
    this.ctx = ctx;
    this.people = people;
  }

  async isTeam(urn: string | undefined): Promise<boolean> {
    if (!urn) return false;
    if (urn === (await this.ctx.identity())) return true;
    const identity = (await this.people.read(urn)) as { companies?: Ref[] } | null;
    const company = await this.ctx.company();
    return urnsOf(identity?.companies).includes(company);
  }

  /** `{ urn, label, team }` for an identity reference. */
  async person(ref: unknown): Promise<{ urn: string; label: string | null; team: boolean } | null> {
    const who = await this.people.who(ref);
    return who ? { ...who, team: await this.isTeam(who.urn) } : null;
  }
}

export function allGroups(ctx: ToolContext): Promise<GroupRecord[]> {
  return recordsOf<GroupRecord>(ctx, 'GROUP', Endpoint.GROUP);
}

/** A group by URN or name. */
export async function findGroup(ctx: ToolContext, value: string, groups?: GroupRecord[]): Promise<GroupRecord> {
  if (isUrn(value)) return ctx.client.read<GroupRecord>(Endpoint.GROUP, value);
  const found = (groups ?? (await allGroups(ctx))).filter((g) => (g.name ?? '').toLowerCase() === value.toLowerCase());
  if (found.length === 1) return ctx.client.read<GroupRecord>(Endpoint.GROUP, found[0]!.urn);
  if (found.length > 1) throw new BaackMcpError('AMBIGUOUS_GROUP', `${found.length} groups are called ${value}: give one by URN.`, { groups: found.map((g) => ({ urn: g.urn, name: g.name })) });
  throw new BaackMcpError('GROUP_NOT_FOUND', `No group is called ${value}. list-groups shows them.`);
}

/** Every membership, or a group's. */
export async function memberships(ctx: ToolContext, groupUrn?: string): Promise<MembershipRecord[]> {
  const all = await recordsOf<MembershipRecord>(ctx, 'GROUP_MEMBERSHIP', Endpoint.GROUP_MEMBERSHIP, groupUrn ? { contextEntityUrns: [groupUrn] } : {});
  return groupUrn ? all.filter((m) => m.group?.urn === groupUrn) : all;
}

/** Who a post in a group's threads would reach outside the team: its active members who aren't on the team. */
export async function outsideMembers(team: Team, members: MembershipRecord[]) {
  const outside = [];
  for (const member of members) {
    if (member.status !== 'ACTIVE') continue;
    if (await team.isTeam(member.identity?.urn)) continue;
    const who = await team.people.who(member.identity);
    outside.push({ urn: member.identity?.urn ?? null, label: who?.label ?? null, inApp: member.inAppNotification ?? null, email: member.emailNotification ?? null });
  }
  return outside;
}

export function readThread(ctx: ToolContext, urn: string): Promise<ThreadRecord> {
  if (!isUrn(urn)) throw new BaackMcpError('BAD_ARGUMENT', `A thread is given by its URN (from list-threads): ${urn}`);
  return ctx.client.read<ThreadRecord>(Endpoint.MESSAGE_THREAD, urn);
}

/** The threads of the groups given (each group read for its `messageThreads`), each read in full. */
export async function threadsOf(ctx: ToolContext, groups: GroupRecord[]): Promise<{ thread: ThreadRecord; group: GroupRecord }[]> {
  const out: { thread: ThreadRecord; group: GroupRecord }[] = [];
  const seen = new Set<string>();
  for (const group of groups) {
    const full = group.messageThreads ? group : await ctx.client.read<GroupRecord>(Endpoint.GROUP, group.urn);
    for (const urn of urnsOf(full.messageThreads)) {
      if (seen.has(urn)) continue;
      seen.add(urn);
      out.push({ thread: await readThread(ctx, urn), group: full });
    }
  }
  return out;
}

export function postsInOrder(thread: ThreadRecord): PostRecord[] {
  return [...(thread.posts ?? [])].sort((a, b) => (a.createdTimestamp ? apiTime(a.createdTimestamp) : 0) - (b.createdTimestamp ? apiTime(b.createdTimestamp) : 0));
}

export function threadLinks(thread: ThreadRecord) {
  return {
    tasks: urnsOf(thread.tasks),
    pages: urnsOf(thread.entities),
    projects: urnsOf(thread.projects),
    companies: urnsOf(thread.companies),
    invoices: urnsOf(thread.invoices),
  };
}

/** A thread as list-threads answers it: links, how many posts, the last one, and whether the team replied last. */
export async function summariseThread(thread: ThreadRecord, group: GroupRecord | null, team: Team) {
  const posts = postsInOrder(thread);
  const last = posts.at(-1);
  const lastAuthor = last ? await team.person(last.authorIdentity) : null;
  return {
    urn: thread.urn,
    name: thread.name ?? null,
    purpose: thread.purpose ?? null,
    group: group ? { urn: group.urn, name: group.name ?? null } : thread.group?.urn ? { urn: thread.group.urn, name: null } : null,
    links: threadLinks(thread),
    posts: posts.length,
    lastPost: last ? { urn: last.urn, at: last.createdTimestamp ?? null, by: lastAuthor, excerpt: excerpt(last.content) } : null,
    teamRepliedLast: last ? !!lastAuthor?.team : null,
  };
}

export function excerpt(text: string | undefined, length = 140): string | null {
  if (!text) return null;
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat;
}
