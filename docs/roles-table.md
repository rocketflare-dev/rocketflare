# Roles

Generated from the app’s role matrix (`src/kit.ts`) by `pnpm web roles:table`; do not edit it
by hand. A config test fails when it no longer matches the matrix.

## Properties

| Role | Label | Rank | Sees every row | Platform | Counts as a member | Unit grants as |
| --- | --- | --- | --- | --- | --- | --- |
| `owner` | Owner | 300 | yes | — | yes | itself |
| `admin` | Admin | 200 | yes | — | yes | itself |
| `support` | Support | 200 | yes | yes | — | itself |
| `member` | Member | 100 | — | — | yes | itself |

## Cells

What each role holds on each core subject; `manage` is every action. A condition limits a
rule to the records it names (`you` is the person asking).

| Subject | `owner` | `admin` | `support` | `member` |
| --- | --- | --- | --- | --- |
| all | — | — | access | — |
| Tenant | manage | read | manage | read |
| TenantMember | manage | manage | manage | read |
| Invitation | manage | manage | manage | read |
| ApiKey | manage | manage | manage | — |
| Notification | manage | manage | manage | manage |
| AccessRequest | — | — | — | — |
| ActivityEvent | manage | manage | manage | — |
| User | — | — | — | — |
| File | manage | manage | manage | create, read; delete when ownerUserId = you |
| AiConfig | manage | manage | manage | read |
| Prompt | manage | manage | manage | read |
| Conversation | manage | manage | manage | manage |
| AgentRun | manage | manage | manage | create; manage when requestedByUserId = you |
| Document | manage | manage | manage | create, read; update, delete when ownerUserId = you |
| Group | manage | manage | manage | read |
| FeatureFlag | — | — | — | — |
| Trace | read | read | read | — |
| Feedback | create, read | create, read | create, read | create |
| KnowledgeFact | manage | manage | manage | read, update |
| McpSettings | manage | manage | — | — |
| Integration | manage | manage | read | read |
| IntegrationConnection | manage | manage | read | manage when ownerType = user and ownerUserId = you |
| ExternalMember | read | read | — | — |
