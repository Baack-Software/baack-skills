import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { requestOf } from '../src/core/errors.ts';

describe('requestOf', () => {
  it('names the client endpoint, with what follows it and the query', () => {
    assert.equal(requestOf('GET', 'https://api.test/n/v1/entity/urn:x:entity:1'), 'GET ENTITY urn:x:entity:1');
    assert.equal(requestOf('GET', 'https://api.test/n/v1/entitylist/urn:x:list:1'), 'GET ENTITY_LIST urn:x:list:1');
    assert.equal(requestOf('GET', 'http://localhost:8080/v/v1/entityview/%2Fsectors%2Fvets?language=en-GB'), 'GET ENTITY_VIEW /sectors/vets ?language=en-GB');
    assert.equal(requestOf('POST', 'https://api.test/n/v1/search/'), 'POST SEARCH');
    assert.equal(requestOf('GET', 'https://api.test/n/v1/clientcontext'), 'GET CLIENT_CONTEXT');
    assert.equal(requestOf('POST', 'https://api.test/n/v1/imageitemfile'), 'POST IMAGE_FILE');
  });

  it('gives a path no endpoint matches as it is', () => {
    assert.equal(requestOf('GET', 'https://api.test/x/unknown?a=1'), 'GET /x/unknown?a=1');
  });
});
