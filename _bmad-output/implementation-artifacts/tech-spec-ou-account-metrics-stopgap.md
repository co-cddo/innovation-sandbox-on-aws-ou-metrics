---
title: 'OU Account Metrics Stop-Gap Service'
slug: 'ou-account-metrics-stopgap'
created: '2026-03-04'
status: 'completed'
stepsCompleted: [1, 2, 3, 4]
tech_stack: ['TypeScript', 'AWS CDK', 'NodejsFunction (esbuild)', 'AWS SDK v3', 'Vitest']
files_to_modify: ['package.json', 'tsconfig.json', 'vitest.config.ts', 'cdk.json', 'bin/app.ts', 'lib/ou-metrics-stack.ts', 'lambda/handler.ts', 'test/handler.test.ts', 'test/ou-metrics-stack.test.ts']
code_patterns: ['Single CDK stack', 'NodejsFunction with esbuild', 'paginateListAccountsForParent', 'PutMetricDataCommand', 'Direct Orgs API (management account)']
test_patterns: ['Vitest', 'Mocked AWS SDK clients', 'Handler unit tests', 'CDK snapshot tests']
---

# Tech-Spec: OU Account Metrics Stop-Gap Service

**Created:** 2026-03-04

## Overview

### Problem Statement

Innovation Sandbox on AWS tracks account states across OUs (Available, Active, Frozen, CleanUp, Quarantine, Entry, Exit) but only emits this data as structured logs. No CloudWatch custom metrics expose OU account counts, preventing operators from setting alarms, building dashboards, or proactively managing capacity. Upstream issue [#110](https://github.com/aws-solutions/innovation-sandbox-on-aws/issues/110) will add this natively, but until then a stop-gap is needed.

### Solution

A standalone CDK app deployed to the **AWS Organizations management account** (`955063685555`) in `us-east-1`. A Lambda function is triggered by Organizations events on the default EventBridge bus, plus a scheduled heartbeat. On each invocation, the Lambda queries all 7 ISB OUs via the Organizations API directly (no cross-account role assumption needed) and publishes account counts as CloudWatch metrics under the `InnovationSandbox/OUMetrics` namespace.

### Scope

**In Scope:**
- Standalone CDK TypeScript app (disposable — delete when #110 lands)
- Deploys to the **org management account** (`955063685555`) in **us-east-1**
- Lambda function triggered by Organizations-related EventBridge events on the default bus + scheduled heartbeat every 15 minutes
- Query all 7 ISB OUs via `ListAccountsForParent` Organizations API (direct — no cross-account role needed)
- Publish CloudWatch metrics: AvailableAccounts, ActiveAccounts, FrozenAccounts, CleanupAccounts, QuarantineAccounts, EntryAccounts, ExitAccounts, TotalManagedAccounts
- IAM role with `organizations:ListAccountsForParent` + `cloudwatch:PutMetricData` permissions
- CDK context params for OU IDs (hardcoded — no SSM/RAM dependency)
- Deploy and smoke test via AWS SSO profile `NDX/orgManagement`

**Out of Scope:**
- CloudWatch dashboards or alarms (operators create their own)
- Modifying the upstream Innovation Sandbox codebase
- Querying DynamoDB tables or ISB APIs
- Multi-region deployment
- Subscribing to the ISB custom EventBus
- Cross-account role assumption (not needed — Lambda runs in management account)

## Context for Development

### Codebase Patterns

**Confirmed Clean Slate** — greenfield standalone CDK project. No legacy constraints.

- TypeScript with strict mode (ES2022, NodeNext modules)
- AWS CDK with `NodejsFunction` construct (esbuild bundling, no manual build step)
- AWS SDK v3 direct client usage (no service factories — keep it simple)
- Vitest for unit tests (handler + CDK snapshot)
- Minimal dependencies — no Lambda Powertools, no middy, no Zod

### Files to Create

| File | Purpose |
| ---- | ------- |
| `package.json` | Root package: CDK, AWS SDK v3, Vitest deps |
| `tsconfig.json` | TypeScript strict config (ES2022, NodeNext) |
| `vitest.config.ts` | Vitest configuration |
| `cdk.json` | CDK app config with context params for OU IDs |
| `bin/app.ts` | CDK app entry point — reads context, instantiates stack in us-east-1 |
| `lib/ou-metrics-stack.ts` | CDK stack: Lambda + EventBridge Rules + Schedule + IAM |
| `lambda/handler.ts` | Lambda handler: query 7 OUs → publish 8 metrics |
| `test/handler.test.ts` | Unit tests: mocked SDK clients, verify metric publishing |
| `test/ou-metrics-stack.test.ts` | CDK snapshot test: verify synthesized template |

### Upstream Reference Files

| File | Pattern to Replicate |
| ---- | ------- |
| (upstream) `/source/common/isb-services/sandbox-ou-service.ts` | `paginateListAccountsForParent` with SDK v3 paginator |
| (upstream) `/source/lambdas/metrics/deployment-summary-heartbeat/src/deployment-summary-handler.ts` | OU count aggregation logic (counts 5 OUs — we extend to 7) |
| (upstream) `/source/infrastructure/lib/components/isb-lambda-function.ts` | `NodejsFunction` with ARM64, Node 22, esbuild |

### Technical Decisions

1. **Deploys to org management account** — Lambda runs in `955063685555` and calls Organizations API directly. No cross-account role assumption, no STS, no trust policy issues. Simplest possible IAM model.
2. **Default EventBus only** — ISB's `MoveAccount` calls generate CloudTrail events on the default bus. Captures all account state transitions without cross-stack references.
3. **Organizations API for counts** — `ListAccountsForParent` per OU. Fully decoupled from ISB internals.
4. **All 7 OUs monitored** — Including Entry/Exit transitional OUs (upstream only counts 5). Non-zero Entry/Exit counts indicate stuck accounts, which is operationally important.
5. **Idempotent re-count on every event** — Re-query all OUs on each trigger. Simple, correct, tolerant of missed events.
6. **us-east-1 enforced** — Organizations CloudTrail events flow through us-east-1 (org trail home region). CDK app hardcodes `us-east-1` to prevent accidental mis-deployment.
7. **Hardcoded OU IDs** — CDK context params in `cdk.json`. No SSM/RAM. OU IDs are stable; service is disposable.
8. **No namespace dimension** — Single ISB instance.
9. **Scheduled heartbeat** — EventBridge Scheduler rule runs every 15 minutes to ensure metrics stay fresh during quiet periods. Prevents CloudWatch alarms hitting `INSUFFICIENT_DATA`.
10. **Serialized execution** — `reservedConcurrentExecutions: 1` on the Lambda prevents concurrent invocations publishing conflicting metrics. Safe because each invocation does a full recount.
11. **Explicit retry config on EventBridge targets** — Max event age 6 hours, 3 retry attempts (matching upstream patterns). Prevents default 24h/185-retry hammering on failure.
12. **Use `tsx` for CDK app command** — Not `ts-node`, which has ESM/NodeNext compatibility issues. Matches upstream pattern.

## Implementation Plan

### Tasks

- [x] Task 1: Initialize project scaffolding
  - File: `package.json`
  - Action: Create root package.json with dependencies:
    - `aws-cdk-lib`, `constructs` (CDK infra)
    - `@aws-sdk/client-organizations`, `@aws-sdk/client-cloudwatch` (Lambda runtime — bundled by esbuild)
    - `typescript`, `tsx`, `vitest`, `aws-cdk` (dev deps)
    - `@types/aws-lambda` (dev dep for handler typing)
  - Notes: Set `"type": "module"`. Scripts: `build` (tsc --noEmit), `test` (vitest run), `cdk` (cdk), `deploy` (cdk deploy --profile NDX/orgManagement).
  - Notes: `@aws-sdk/credential-providers` is NOT needed — no cross-account role assumption.

- [x] Task 2: Configure TypeScript
  - File: `tsconfig.json`
  - Action: Create strict TypeScript config targeting ES2022 with NodeNext module resolution. Include `bin`, `lib`, `lambda`, `test` directories. Set `noEmit: true` (esbuild handles transpilation).

- [x] Task 3: Configure Vitest
  - File: `vitest.config.ts`
  - Action: Create Vitest config file.

- [x] Task 4: Configure CDK app
  - File: `cdk.json`
  - Action: Create CDK config pointing to `bin/app.ts` via `npx tsx`. Include context block with the 7 OU IDs:
    ```json
    {
      "app": "npx tsx bin/app.ts",
      "context": {
        "ouIds": {
          "Available": "ou-2laj-oihxgbtr",
          "Active": "ou-2laj-sre4rnjs",
          "Frozen": "ou-2laj-jpffue7g",
          "CleanUp": "ou-2laj-x3o8lbk8",
          "Quarantine": "ou-2laj-mmagoake",
          "Entry": "ou-2laj-2by9v0sr",
          "Exit": "ou-2laj-s1t02mrz"
        }
      }
    }
    ```
  - Notes: No `orgMgtRoleArn` needed — Lambda runs in the management account directly.

- [x] Task 5: Create CDK app entry point
  - File: `bin/app.ts`
  - Action: Create CDK App that reads context value `ouIds` and instantiates `OuMetricsStack`. Validate that `ouIds` is present and has all 7 keys; throw clear error if missing. Hardcode env to `us-east-1` with account `955063685555`.
  - Notes: Stack name: `OuMetricsStopGap`.

- [x] Task 6: Create CDK stack
  - File: `lib/ou-metrics-stack.ts`
  - Action: Create `OuMetricsStack` extending `cdk.Stack` containing:
    1. **Lambda function** using `NodejsFunction`:
       - Runtime: Node.js 22.x, ARM64 architecture
       - Entry: `lambda/handler.ts`, handler export: `handler`
       - Timeout: 1 minute
       - Memory: 256 MB
       - `reservedConcurrentExecutions: 1` (serialize invocations)
       - Environment variables:
         - `OU_IDS`: JSON-stringified map from context
         - `METRIC_NAMESPACE`: `InnovationSandbox/OUMetrics`
         - `NODE_OPTIONS`: `--enable-source-maps`
       - Bundling: esbuild (default NodejsFunction behaviour), sourceMap enabled
    2. **EventBridge Rule 1** — CloudTrail API calls on default bus:
       - `source: ["aws.organizations"]`
       - `detail-type: ["AWS API Call via CloudTrail"]`
       - `detail.eventSource: ["organizations.amazonaws.com"]`
       - `detail.eventName: ["MoveAccount", "CreateAccount", "CloseAccount", "RemoveAccountFromOrganization"]`
       - Target: Lambda with `maxEventAge: Duration.hours(6)`, `retryAttempts: 3`
    3. **EventBridge Rule 2** — Native Organizations events on default bus:
       - `source: ["aws.organizations"]`
       - `detail-type: ["AWS Organizations Event"]`
       - `detail.eventName: ["CreateAccountResult"]`
       - Target: Lambda with `maxEventAge: Duration.hours(6)`, `retryAttempts: 3`
    4. **EventBridge Schedule** — Heartbeat every 15 minutes:
       - `schedule: Schedule.rate(Duration.minutes(15))`
       - Target: Lambda
    5. **IAM permissions** on the Lambda execution role:
       - `organizations:ListAccountsForParent` on `*` (Organizations doesn't support resource-level permissions for this action)
       - `cloudwatch:PutMetricData` on `*` (PutMetricData doesn't support resource-level permissions)
  - Notes: No VPC, no DLQ. No `sts:AssumeRole` needed.

- [x] Task 7: Create Lambda handler
  - File: `lambda/handler.ts`
  - Action: Create the Lambda handler function with this flow:
    1. **Instantiate SDK clients outside handler** (connection reuse across warm invocations):
       - `OrganizationsClient({ region: "us-east-1" })`
       - `CloudWatchClient({ region: "us-east-1" })`
    2. **Parse environment at module level**: Read `OU_IDS` (JSON parse into `Record<string, string>`), `METRIC_NAMESPACE` from `process.env`. Throw if missing.
    3. **Handler function**: `async (event: unknown): Promise<void>`
       - **Query all 7 OUs**: For each OU in `OU_IDS`, call `paginateListAccountsForParent` and count returned accounts. Build `Record<string, number>` of OU name → count.
       - **Calculate total**: Sum all 7 counts.
       - **Publish metrics**: `PutMetricDataCommand` with namespace `METRIC_NAMESPACE` and 8 `MetricDatum` entries:
         - `AvailableAccounts`, `ActiveAccounts`, `FrozenAccounts`, `CleanupAccounts`, `QuarantineAccounts`, `EntryAccounts`, `ExitAccounts` (value = count per OU)
         - `TotalManagedAccounts` (value = sum of all 7)
         - All use `Unit: "Count"`, current timestamp
       - **Log**: `console.log` the counts object for CloudWatch Logs visibility.
       - **Error handling**: Let errors propagate (Lambda marks invocation as failed). Log with `console.error` in catch block, then re-throw.
  - Notes: The event payload is not used — we always do a full recount regardless of trigger source (EventBridge event or schedule). Handler type is `unknown` since it handles both event types.

- [x] Task 8: Write Lambda unit tests
  - File: `test/handler.test.ts`
  - Action: Create Vitest unit tests covering:
    1. **Happy path**: Mock `OrganizationsClient` to return known account lists for each OU. Mock `CloudWatchClient` to capture `PutMetricData` calls. Invoke handler. Assert:
       - `ListAccountsForParent` called 7 times (once per OU)
       - `PutMetricData` called once with 8 `MetricDatum` entries
       - Metric values match the mocked account counts
       - Metric namespace is `InnovationSandbox/OUMetrics`
       - All metrics have `Unit: "Count"`
    2. **Organizations API error**: Mock `OrganizationsClient` to throw. Assert handler throws (does not silently swallow).
    3. **CloudWatch API error**: Mock `CloudWatchClient` to throw on `PutMetricData`. Assert handler throws.
    4. **Empty OUs**: Mock all OUs returning 0 accounts. Assert all metrics published with value 0 and total is 0.
  - Notes: Use `vi.mock` to mock the AWS SDK clients. Mock at the `send` method level.

- [x] Task 9: Write CDK snapshot test
  - File: `test/ou-metrics-stack.test.ts`
  - Action: Create CDK snapshot test that:
    1. Instantiates `OuMetricsStack` with test context values for `ouIds`
    2. Synthesizes the template via `Template.fromStack()`
    3. Asserts the template contains: 1 Lambda function, 3 EventBridge rules (2 event-driven + 1 schedule), IAM policy with `organizations:ListAccountsForParent` and `cloudwatch:PutMetricData`
    4. Snapshot test: `expect(template.toJSON()).toMatchSnapshot()`

- [x] Task 10: Install, build, and verify
  - Action: Run `npm install`, `npm run build` (tsc --noEmit), `npm test`. All must pass.
  - Notes: Verification step, not a code change.

- [ ] Task 11: Deploy and smoke test
  - Action: Deploy and verify against live environment:
    1. `npx cdk deploy --profile NDX/orgManagement` — deploy the stack
    2. Check the Lambda function exists in us-east-1 in account `955063685555`
    3. Wait for the 15-minute heartbeat to fire (or invoke the Lambda manually via console/CLI)
    4. Verify CloudWatch metrics appear under `InnovationSandbox/OUMetrics` namespace with 8 metrics
    5. Verify metric values match current OU counts (Available≈198, Active≈5, Quarantine≈20, etc.)
    6. Check Lambda CloudWatch Logs show the structured count output
  - Notes: Use AWS SSO profile `NDX/orgManagement`. Can invoke Lambda manually to test without waiting: `aws lambda invoke --function-name OuMetricsStopGap-OuMetricsHandler --profile NDX/orgManagement --region us-east-1 /dev/stdout`

### Acceptance Criteria

- [ ] AC 1: Given an AWS Organizations `MoveAccount` CloudTrail event fires on the default EventBridge bus, when the event matches the rule pattern, then the Lambda function is invoked.
- [ ] AC 2: Given an AWS Organizations `CreateAccountResult` native event fires on the default bus, when the event matches the rule pattern, then the Lambda function is invoked.
- [ ] AC 3: Given 15 minutes have elapsed since the last scheduled invocation, when the schedule fires, then the Lambda function is invoked (heartbeat).
- [ ] AC 4: Given the Lambda is invoked, when it executes, then it queries `ListAccountsForParent` for all 7 OUs (Available, Active, Frozen, CleanUp, Quarantine, Entry, Exit) directly via the Organizations API.
- [ ] AC 5: Given all 7 OU counts are retrieved, when the Lambda publishes metrics, then 8 CloudWatch metrics are published under namespace `InnovationSandbox/OUMetrics`: AvailableAccounts, ActiveAccounts, FrozenAccounts, CleanupAccounts, QuarantineAccounts, EntryAccounts, ExitAccounts, TotalManagedAccounts.
- [ ] AC 6: Given all 7 OU counts are retrieved, when TotalManagedAccounts is published, then its value equals the sum of all 7 individual OU counts.
- [ ] AC 7: Given all metrics are published, when viewed in CloudWatch, then each metric has `Unit: "Count"` and a current timestamp.
- [ ] AC 8: Given the Organizations API call fails, when the error occurs, then the Lambda logs the error and fails the invocation (does not silently succeed with stale/zero data).
- [ ] AC 9: Given the CloudWatch PutMetricData call fails, when the error occurs, then the Lambda logs the error and fails the invocation.
- [ ] AC 10: Given `cdk synth` is run with valid context params, when synthesis completes, then the output template contains: one Lambda function (reservedConcurrentExecutions=1), three EventBridge rules (CloudTrail + native + schedule), and IAM policy with `organizations:ListAccountsForParent` and `cloudwatch:PutMetricData`.
- [ ] AC 11: Given `npm test` is run, when all tests execute, then all unit tests and snapshot tests pass.
- [ ] AC 12: Given the stack is deployed to account `955063685555` in `us-east-1` via `--profile NDX/orgManagement`, when the Lambda is invoked, then CloudWatch metrics appear with correct OU counts.

## Additional Context

### Dependencies

- **Runtime:**
  - `@aws-sdk/client-organizations` — `ListAccountsForParent` with paginator
  - `@aws-sdk/client-cloudwatch` — `PutMetricData`
- **Infrastructure:**
  - `aws-cdk-lib` — CDK constructs (NodejsFunction, Rule, Schedule, etc.)
  - `constructs` — CDK constructs library
- **Dev:**
  - `typescript`, `tsx`, `aws-cdk` (CLI), `vitest`, `@types/aws-lambda`
- **External:**
  - CloudTrail active in the organization — managed by Control Tower
  - AWS SSO profile `NDX/orgManagement` for deployment

### Testing Strategy

- **Unit tests (Vitest):** Mock AWS SDK clients at the `send` method level. Test happy path (correct metric values), error paths (API failures propagated), and edge cases (empty OUs). 4 test cases minimum.
- **CDK snapshot test (Vitest):** Synthesize stack template and assert expected resources, IAM policies, and EventBridge patterns. Snapshot for regression detection.
- **Smoke test (post-deploy, live):**
  1. Deploy stack: `npx cdk deploy --profile NDX/orgManagement`
  2. Invoke Lambda manually or wait for 15-min heartbeat
  3. Verify: CloudWatch metrics console → `InnovationSandbox/OUMetrics` namespace → 8 metrics with correct counts
  4. Verify: Lambda CloudWatch Logs → structured count output logged

### Notes

- **Deployment target:** Org management account `955063685555`, region `us-east-1`
- **AWS SSO profile:** `NDX/orgManagement`
- **Current OU state (2026-03-04):** Available=198, Active=5, Quarantine=20, Frozen=0, CleanUp=0, Entry=0, Exit=0, Total=223
- **ISB namespace:** `ndx`
- **Account Pool OU:** `ou-2laj-4dyae1oa` (`ndx_InnovationSandboxAccountPool`)
- **OU IDs:** Available=`ou-2laj-oihxgbtr`, Active=`ou-2laj-sre4rnjs`, Frozen=`ou-2laj-jpffue7g`, CleanUp=`ou-2laj-x3o8lbk8`, Quarantine=`ou-2laj-mmagoake`, Entry=`ou-2laj-2by9v0sr`, Exit=`ou-2laj-s1t02mrz`
- This service is intentionally disposable — `cdk destroy --profile NDX/orgManagement` when upstream issue #110 is implemented.

### EventBridge Rule Patterns

**Rule 1 — CloudTrail API calls:**
```json
{
  "source": ["aws.organizations"],
  "detail-type": ["AWS API Call via CloudTrail"],
  "detail": {
    "eventSource": ["organizations.amazonaws.com"],
    "eventName": ["MoveAccount", "CreateAccount", "CloseAccount", "RemoveAccountFromOrganization"]
  }
}
```

**Rule 2 — Native Organizations events (filtered to account creation results):**
```json
{
  "source": ["aws.organizations"],
  "detail-type": ["AWS Organizations Event"],
  "detail": {
    "eventName": ["CreateAccountResult"]
  }
}
```

**Rule 3 — Scheduled heartbeat (every 15 minutes):**
```
Schedule.rate(Duration.minutes(15))
```

### Adversarial Review Findings Addressed

| Finding | Resolution |
| ------- | ---------- |
| F1: OrgMgtRole trust policy blocks direct AssumeRole | **Eliminated** — Deploy to management account, no role assumption needed |
| F2: Deployment target account never specified | **Fixed** — Explicit: management account `955063685555` |
| F3: Wrong role name pattern (underscores vs hyphens) | **Eliminated** — No role ARN needed |
| F4: No scheduled fallback, metrics go stale | **Fixed** — Added 15-minute heartbeat schedule (Rule 3) |
| F5: ts-node fails with ESM/NodeNext | **Fixed** — Using `tsx` instead of `ts-node` |
| F6: EventBridge Rule 2 too broad | **Fixed** — Filtered to `eventName: ["CreateAccountResult"]` |
| F7: No DLQ/retry config on EventBridge targets | **Fixed** — Added `maxEventAge: 6h`, `retryAttempts: 3` |
| F8: Concurrent Lambda invocations | **Fixed** — Added `reservedConcurrentExecutions: 1` |
| F9: No retry/backoff on Organizations API | **Accepted** — Low scale, not worth the complexity for a stop-gap |
| F10: Missing NODE_OPTIONS for source maps | **Fixed** — Added to Lambda environment variables |
| F11: No CDK snapshot tests | **Fixed** — Added Task 9 and `test/ou-metrics-stack.test.ts` |
| F12: ouIds CLI context param fragile | **Fixed** — `cdk.json` is primary config; deploy command uses it directly |
| F13: CloudTrail region oversimplification | **Accepted** — Correct enough for this environment (Control Tower org trail) |
| F14: Upstream counts 5 OUs not 7 | **Documented** — Spec explicitly notes this is an intentional extension |
| F15: No namespace dimension | **Accepted** — Single ISB instance |

## Review Notes
- Adversarial review completed
- Findings: 16 total, 9 fixed, 7 skipped (noise/by-design)
- Resolution approach: auto-fix
- Fixes applied: .gitignore added, parallel OU queries (Promise.all), heartbeat rule retry config, PutMetricData IAM namespace condition, vi.hoisted() test mocks, tsconfig dead settings removed, JSON.parse try/catch, async generator mocks
