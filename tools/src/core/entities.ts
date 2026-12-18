/**
 * Reading entities with exact matches only (safety rule 6). The entity view answers a path, or even a URN, with the
 * best version it has: another language or variant, or another entity. A caller that asked for one entity must get
 * that entity or an error, never a fallback it then writes to.
 */

import { Endpoint, type BaackClient, type Entity } from '@baack-software/baack-ts-client';
import { BaackMcpError } from './errors.ts';
import { listItems, type ItemSummary } from './items.ts';

/** An entity by path, language and variant (`''` is the default variant). */
export interface PathLocator {
  path: string;
  language: string;
  variant: string;
}

/** An entity by URN. */
export interface UrnLocator {
  urn: string;
}

export type EntityLocator = PathLocator | UrnLocator;


export function isUrnLocator(locator: EntityLocator): locator is UrnLocator {
  return 'urn' in locator && typeof locator.urn === 'string';
}

/**
 * Reads one entity's live view, and checks it is the one asked for: by URN, the same URN; by path, the same language,
 * variant, and a name that is that path's (`/<company>/content<path>`). Throws `ENTITY_MISMATCH` otherwise.
 */
export async function readEntity(client: BaackClient, locator: EntityLocator): Promise<Entity> {
  if (isUrnLocator(locator)) {
    const entity = await client.read<Entity>(Endpoint.ENTITY_VIEW, locator.urn);
    if (entity.urn !== locator.urn) {
      throw mismatch(`The entity view answered ${locator.urn} with another entity, ${entity.urn}.`, entity);
    }
    return entity;
  }

  const path = normalisePath(locator.path);
  const entity = await client.read<Entity>(Endpoint.ENTITY_VIEW, path, {
    language: locator.language,
    variant: locator.variant,
  });
  const problems: string[] = [];
  if (entity.language.toLowerCase() !== locator.language.toLowerCase()) {
    problems.push(`language ${entity.language}, not ${locator.language}`);
  }
  if ((entity.variant ?? '') !== locator.variant) {
    problems.push(`variant "${entity.variant ?? ''}", not "${locator.variant}"`);
  }
  if (pathOf(entity.name) !== path) {
    problems.push(`name ${entity.name}, not the content at ${path}`);
  }
  if (problems.length > 0) {
    throw mismatch(
      `The entity view answered ${path} (${locator.language}, variant "${locator.variant}") with a fallback: ` +
        `${problems.join('; ')}. There is no exact match.`,
      entity,
    );
  }
  return entity;
}

/**
 * The kinds of entity, told apart by the prefix the API gives their names:
 *
 * - `content`: a page or other content, `/<company>/content<path>`, read by path, language and variant.
 * - `company`, `group`, `identity`: a company's, group's or identity's own content, `/<company>/<kind>/<urn>`. Setting
 *   an entity as a company's entity renames it to the company form, so it no longer answers its old path.
 * - `other`: a name with none of these prefixes. Read these by URN.
 */
export type EntityKind = 'content' | 'company' | 'group' | 'identity' | 'other';

export interface EntityName {
  kind: EntityKind;
  /** The company segment of the name. */
  company?: string;
  /** For content: the path the name stands for, without the company's prefix. */
  path?: string;
  /** For a company, group or identity entity: the URN of what it belongs to. */
  ownerUrn?: string;
}

export function parseEntityName(name: string): EntityName {
  const content = /^\/([^/]+)\/content(\/.*)?$/.exec(name);
  if (content) return { kind: 'content', company: content[1]!, path: normalisePath(content[2] ?? '/') };
  const owned = /^\/([^/]+)\/(company|group|identity)\/(.+?)\/?$/.exec(name);
  if (owned) return { kind: owned[2] as EntityKind, company: owned[1]!, ownerUrn: owned[3]! };
  return { kind: 'other' };
}

/** The page path a content entity's name stands for: `/<company>/content/blog/post` is `/blog/post`. */
export function pathOf(name: string): string | undefined {
  return parseEntityName(name).path;
}

/** A path with one leading slash and no trailing one: `blog/post/` is `/blog/post`, and `''` is `/`. */
export function normalisePath(path: string): string {
  const trimmed = path.trim().replace(/^\/+|\/+$/g, '');
  return `/${trimmed}`;
}

function mismatch(message: string, entity: Entity): BaackMcpError {
  return new BaackMcpError('ENTITY_MISMATCH', message, {
    returned: { urn: entity.urn, name: entity.name, language: entity.language, variant: entity.variant ?? '' },
  });
}

/** An entity as the tools show it: who it is, its state, and its items by name and sortOrder. */
export interface EntitySummary {
  urn: string;
  name: string;
  /** What kind of entity its name says it is: page content, or a company's, group's or identity's own. */
  kind: EntityKind;
  /** For content: the path its name stands for, without the company's prefix. */
  path?: string;
  /** For a company, group or identity entity: the URN of what it belongs to. */
  ownerUrn?: string;
  language: string;
  variant: string;
  status: Entity['status'];
  publishTimestamp?: string | null;
  updatedTimestamp?: string | null;
  alternativeLanguages?: { urn: string; language?: string; name?: string }[];
  items: ItemSummary[];
}

export function summariseEntity(entity: Entity): EntitySummary {
  const parsed = parseEntityName(entity.name);
  const summary: EntitySummary = {
    urn: entity.urn,
    name: entity.name,
    kind: parsed.kind,
    ...(parsed.path ? { path: parsed.path } : {}),
    ...(parsed.ownerUrn ? { ownerUrn: parsed.ownerUrn } : {}),
    language: entity.language,
    variant: entity.variant ?? '',
    status: entity.status,
    publishTimestamp: entity.publishTimestamp ?? null,
    updatedTimestamp: entity.updatedTimestamp ?? null,
    items: listItems(entity),
  };
  if (entity.alternativeLanguages?.length) {
    summary.alternativeLanguages = entity.alternativeLanguages.map((alt) => ({
      urn: alt.urn,
      ...(alt.language ? { language: alt.language } : {}),
      ...(alt.name ? { name: alt.name } : {}),
    }));
  }
  return summary;
}
