# Innovation Sandbox on AWS — OU Account Metrics (Stop-Gap)

A standalone CDK app that publishes CloudWatch custom metrics for account counts across Innovation Sandbox on AWS (ISB) Organisational Units. This is a stop-gap service until upstream [issue #110](https://github.com/aws-solutions/innovation-sandbox-on-aws/issues/110) adds native metric support.

## Why

ISB tracks account states across OUs (Available, Active, Frozen, CleanUp, Quarantine, Entry, Exit) but only emits this data as structured logs. There are no CloudWatch custom metrics exposing OU account counts, which prevents operators from setting alarms, building dashboards, or proactively managing capacity.

## What it does

A Lambda function runs in the AWS Organizations management account. On each invocation it:

1. Queries all 7 ISB OUs via the Organizations `ListAccountsForParent` API
2. Publishes 8 CloudWatch metrics under the `InnovationSandbox/OUMetrics` namespace

The Lambda is triggered by:

- **EventBridge Rule 1** — CloudTrail API calls: `MoveAccount`, `CreateAccount`, `CloseAccount`, `RemoveAccountFromOrganization`
- **EventBridge Rule 2** — Native Organizations events: `CreateAccountResult`
- **EventBridge Schedule** — Heartbeat every 15 minutes (ensures metrics stay fresh during quiet periods)

Each invocation does a full recount of all OUs regardless of the trigger, making it idempotent and tolerant of missed events.

## Metrics reference

All metrics are published to the `InnovationSandbox/OUMetrics` namespace with `Unit: Count`.

| Metric Name | Description |
|---|---|
| `AvailableAccounts` | Accounts in the Available OU — ready to be leased to users |
| `ActiveAccounts` | Accounts in the Active OU — currently leased to a sandbox user |
| `FrozenAccounts` | Accounts in the Frozen OU — lease expired, pending cleanup |
| `CleanUpAccounts` | Accounts in the CleanUp OU — resources being destroyed |
| `QuarantineAccounts` | Accounts in the Quarantine OU — cleanup failed, needs manual intervention |
| `EntryAccounts` | Accounts in the Entry OU — transitional, being moved into the pool |
| `ExitAccounts` | Accounts in the Exit OU — transitional, being moved out of the pool |
| `TotalManagedAccounts` | Sum of all 7 OU counts above |

### Setting up alarms

Example alarms your team may want to create:

| Alarm | Metric | Condition | Rationale |
|---|---|---|---|
| Low available accounts | `AvailableAccounts` | `< 10` for 1 datapoint | Pool running low, users may not be able to get a sandbox |
| Stuck quarantine growth | `QuarantineAccounts` | `> 30` for 2 datapoints | Cleanup failures accumulating, needs manual triage |
| Non-zero Entry/Exit | `EntryAccounts` or `ExitAccounts` | `> 0` for 4 datapoints (1 hour) | Accounts stuck in transitional OUs |
| Total drift | `TotalManagedAccounts` | outside expected range | Accounts added/removed from the pool unexpectedly |
| Metrics going stale | Any metric | `INSUFFICIENT_DATA` for 30 min | Lambda may be failing — check its CloudWatch Logs |

All alarms should use the `InnovationSandbox/OUMetrics` namespace. No dimensions are used — metrics are bare names.

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│  AWS Organizations Management Account (955063685555)    │
│  Region: us-east-1                                      │
│                                                         │
│  ┌──────────────┐    ┌────────────────────────────────┐ │
│  │  EventBridge  │───▶│  Lambda (OuMetricsHandler)     │ │
│  │  - CloudTrail │    │                                │ │
│  │  - Native Org │    │  1. Query 7 OUs (Orgs API)    │ │
│  │  - Schedule   │    │  2. Publish 8 CW metrics      │ │
│  │    (15 min)   │    │                                │ │
│  └──────────────┘    └──────────┬─────────────────────┘ │
│                                  │                       │
│                                  ▼                       │
│                        ┌─────────────────┐               │
│                        │   CloudWatch     │               │
│                        │   InnovationSandbox/OUMetrics   │
│                        └─────────────────┘               │
└─────────────────────────────────────────────────────────┘
```

## OU IDs

These are configured in `cdk.json` and are specific to the NDX ISB deployment:

| OU Name | OU ID |
|---|---|
| Available | `ou-2laj-oihxgbtr` |
| Active | `ou-2laj-sre4rnjs` |
| Frozen | `ou-2laj-jpffue7g` |
| CleanUp | `ou-2laj-x3o8lbk8` |
| Quarantine | `ou-2laj-mmagoake` |
| Entry | `ou-2laj-2by9v0sr` |
| Exit | `ou-2laj-s1t02mrz` |

## Prerequisites

- Node.js 22+
- AWS CDK CLI (`npm install -g aws-cdk` or use `npx cdk`)
- AWS SSO profile `NDX/orgManagement` configured for the management account

## Quick start

```bash
npm install
npm run build    # TypeScript type check
npm test         # Run unit + snapshot tests
```

## Deploy

```bash
npx cdk deploy --profile NDX/orgManagement
```

The stack deploys to `us-east-1` in account `955063685555`. It is hardcoded to this region because Organizations CloudTrail events flow through the org trail home region.

## Verify

Invoke the Lambda manually:

```bash
aws lambda invoke \
  --function-name $(aws lambda list-functions --profile NDX/orgManagement --region us-east-1 --query "Functions[?contains(FunctionName, 'OuMetrics')].FunctionName" --output text) \
  --profile NDX/orgManagement \
  --region us-east-1 \
  --log-type Tail \
  /tmp/ou-metrics-output.json
```

Check metrics exist:

```bash
aws cloudwatch list-metrics \
  --namespace "InnovationSandbox/OUMetrics" \
  --profile NDX/orgManagement \
  --region us-east-1
```

## Tear down

This service is intentionally disposable. When upstream issue [#110](https://github.com/aws-solutions/innovation-sandbox-on-aws/issues/110) is implemented:

```bash
npx cdk destroy --profile NDX/orgManagement
```

## IAM permissions

The Lambda execution role has two permissions:

- `organizations:ListAccountsForParent` on `*` (Organizations doesn't support resource-level permissions for this action)
- `cloudwatch:PutMetricData` on `*` with condition `cloudwatch:namespace = InnovationSandbox/OUMetrics`

No cross-account role assumption is needed — the Lambda runs in the management account and calls the Organizations API directly.

## Licence

[MIT](LICENSE)
