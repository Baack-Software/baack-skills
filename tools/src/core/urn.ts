/**
 * Telling a URN from the other things a person can give in its place: a name, a path, `me`. The API's URNs are bare
 * UUIDs (`f640a93b-c29b-4886-946f-e22f63789552`); the `urn:` form is accepted too.
 */

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function isUrn(value: string): boolean {
  return UUID.test(value) || value.startsWith('urn:');
}
