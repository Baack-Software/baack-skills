/**
 * Who the token is: its API client, company and identity, to check before a write. Token hashes and login URLs are
 * left out.
 */

import { Endpoint, type BaackClient, type ClientContext } from '@baack-software/baack-ts-client';

export interface ClientContextSummary {
  apiUrl: string;
  hasBearer: boolean;
  hasSession: boolean;
  client?: { urn?: string; clientID?: string; scope?: string | null };
  company?: { urn?: string; name?: string | null };
  identity?: { urn?: string; label?: string | null };
  user?: { urn?: string; role?: string | null };
}

export async function readClientContext(client: BaackClient, apiUrl: string): Promise<ClientContextSummary> {
  const context = await client.read<ClientContext>(Endpoint.CLIENT_CONTEXT, '');
  const summary: ClientContextSummary = {
    apiUrl,
    hasBearer: context.hasBearer === true,
    hasSession: context.hasSession === true,
  };
  if (context.client) {
    summary.client = { urn: context.client.urn, clientID: context.client.clientID, scope: context.client.scope ?? null };
  }
  if (context.company) summary.company = { urn: context.company.urn, name: context.company.name ?? null };
  if (context.identity) summary.identity = { urn: context.identity.urn, label: context.identity.label ?? null };
  if (context.user) summary.user = { urn: context.user.urn, role: context.user.role ?? null };
  return summary;
}
