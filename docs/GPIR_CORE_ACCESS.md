# GPIR Core access management

The identity key is the verified GPIR user UUID and registered OAuth client. A seat, ChatGPT profile, or matching email cannot grant access. Keep personal and Business registrations separate. Existing static Reader bindings are checked at the gateway, then evaluated by Core. The cloud agent remains isolated.

| Profile | Archive search and fetch | Relay health | Vacancies |
|---|---|---|---|
| administrator (confirmed admin Reader) | Yes | Yes | Approved binding |
| publisher or analyst | Yes | Yes | Approved binding |
| internal_reader | Yes | No | Approved binding |
| external_reader | Active production subscription only | No | Same subscription plus explicit vacancy grant |

The protected web surfaces retain their existing admin Reader exemption. The two application admins retain the same Reader policy when connected under their approved identities. An already approved, pinned legacy administrator with an active, unexpired existing-reader registry row retains the established Core read entitlement while new managed onboarding is disabled, only when the native gateway confirms the exact legacy pair and the registered callback still matches. A suspended, expired, changed-callback or nonlegacy grant remains denied; the correction does not activate managed onboarding or change a grant. The internal roles do not imply a website subscription. Publisher and analyst are distinct assignments with identical MCP read capabilities today. No role authorizes publication, credentials, production actions or account administration through a Reader token.

## Operator procedure

Use the existing private database administration channel. Do not commit identities or callback details. Register a confirmed, dedicated Reader and an approved exact OAuth callback through the existing owner process. Use the already approved rollout. A new Reader grant can restrict direct data access for that identity. Review the effect before activating. Never repurpose a legacy admin client as an external client.

Call the private routine with bound parameters in this order. The default is suspension. Explicit activation requires an approval reference. External access requires a finite expiry and a live paid subscription.

```sql
select gpir_mcp_access_private.assign_access(
  $1::uuid, $2::uuid, $3::text, $4::text, $5::boolean,
  $6::timestamptz, $7::text, $8::boolean
);
```

1. Supply user UUID, client UUID, exact callback, profile, vacancy approval, expiry, approval ticket, and activation boolean.
2. Have the user complete OAuth. Request discovery and execution both enforce the effective permissions. Renewals require the same current grant.
3. Suspend a recorded binding with false and a new ticket. Preserve the row for denial and the event history. Revoke the client session as part of offboarding. Do not delete the row to suspend a legacy binding.
4. Inspect private access_events for operator, ticket and decision. No future seats are pre-authorized.
5. If a release fails before gateway activation, leave grants unchanged. Do not provision through an older gateway. Preserve the policy when recovering the gateway. Never roll back to an older gateway with active external grants.

## Authenticated MCP discovery audit

The existing protected Edge function logs receive a `GPIR_MCP_DISCOVERY_V1` receipt for each successful OAuth `tools/list` result. It includes the verified Reader and client IDs, effective GCAM role and vacancy entitlement, gateway version, deployment and execution IDs where supplied by the runtime, timestamp, HTTP status, and tool count and names from the serialized response. Cloud-agent and non-OAuth sessions do not emit this receipt. Use existing project-restricted log access and retention. Never capture credentials, headers, JSON-RPC arguments, or GPIR record contents in discovery evidence.

The protected G1 release uses discovery-only mode for this change. It patches the current private gateway and leaves database policy and grants intact, including migration `20261230091018`. Recovery uses the same protected workflow with the reviewed pre-audit gateway bundle and retains existing receipts under the log retention policy.

For acceptance, correlate one existing authenticated discovery receipt per approved hosted Reader with the catalogue exposed by ChatGPT. A receipt containing the vacancy tool plus a same-binding ChatGPT inventory omitting it establishes a connector-side discrepancy. Execute the vacancy tool once per Reader when available. Production deployment and both individually authenticated receipts are pending.
