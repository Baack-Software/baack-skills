import type { Entity } from '@baack-software/baack-ts-client';

export const POST_URN = 'urn:baack:entity:post-1';

export function post(overrides: Partial<Entity> = {}): Entity {
  return {
    urn: POST_URN,
    url: 'https://api.test.baack.co/n/v1/entity/' + POST_URN,
    status: 'PUBLISHED_WITH_DRAFTS',
    name: '/acme/content/blog/hello',
    language: 'en-GB',
    variant: '',
    publishTimestamp: '2026-11-26T09:00:00',
    texts: [
      {
        urn: 'urn:baack:textitem:title',
        name: 'title',
        sortOrder: 0,
        value: 'Hello',
        isPublished: true,
        entity: { urn: POST_URN } as Entity,
      },
      { urn: 'urn:baack:textitem:caption-1', name: 'caption', sortOrder: 1, value: 'Second', isPublished: true },
      { urn: 'urn:baack:textitem:caption-0', name: 'caption', sortOrder: 0, value: 'First', isPublished: true },
    ],
    markdowns: [{ urn: 'urn:baack:markdownitem:body', name: 'body', sortOrder: 0, value: '<p>Hi</p>', isPublished: true }],
    references: [
      {
        urn: 'urn:baack:referenceitem:author',
        name: 'author',
        sortOrder: 0,
        entityReference: { urn: 'urn:baack:entity:author-1', url: 'x', name: '/acme/content/people/a' } as Entity,
      },
    ],
    ...overrides,
  };
}
