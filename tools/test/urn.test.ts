import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isUrn } from '../src/core/urn.ts';
import { company } from './work-community-fake.ts';

describe('isUrn', () => {
  it('accepts the bare UUIDs the API answers, and the urn: form', () => {
    assert.ok(isUrn('f640a93b-c29b-4886-946f-e22f63789552'));
    assert.ok(isUrn('urn:task:1'));
  });

  it('refuses names, paths and parts of a UUID', () => {
    for (const value of ['me', 'Launch', '/sectors/vets', 'f640a93b', '/f640a93b-c29b-4886-946f-e22f63789552', '']) assert.ok(!isUrn(value), value);
  });

  it('is tested on URNs shaped like the API\'s: the fake gives bare UUIDs', () => {
    const { fake, copy, sam, question, page } = company();
    for (const urn of [copy.urn, sam.urn, question.urn, page.urn, fake.identityUrn]) assert.match(urn, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  });
});
