import * as cdk from "aws-cdk-lib";
import * as events from "aws-cdk-lib/aws-events";
import * as targets from "aws-cdk-lib/aws-events-targets";
import * as iam from "aws-cdk-lib/aws-iam";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import * as lambda from "aws-cdk-lib/aws-lambda";
import { Construct } from "constructs";
import * as path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface OuMetricsStackProps extends cdk.StackProps {
  ouIds: Record<string, string>;
}

export class OuMetricsStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: OuMetricsStackProps) {
    super(scope, id, props);

    const metricNamespace = "InnovationSandbox/OUMetrics";

    const fn = new NodejsFunction(this, "OuMetricsHandler", {
      entry: path.join(__dirname, "..", "lambda", "handler.ts"),
      handler: "handler",
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      timeout: cdk.Duration.minutes(1),
      memorySize: 256,
      reservedConcurrentExecutions: 1,
      environment: {
        OU_IDS: JSON.stringify(props.ouIds),
        METRIC_NAMESPACE: metricNamespace,
        NODE_OPTIONS: "--enable-source-maps",
      },
      bundling: {
        sourceMap: true,
      },
    });

    fn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["organizations:ListAccountsForParent"],
        resources: ["*"],
      }),
    );

    fn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["cloudwatch:PutMetricData"],
        resources: ["*"],
        conditions: {
          StringEquals: {
            "cloudwatch:namespace": metricNamespace,
          },
        },
      }),
    );

    const lambdaTarget = new targets.LambdaFunction(fn, {
      maxEventAge: cdk.Duration.hours(6),
      retryAttempts: 3,
    });

    // Rule 1: CloudTrail API calls
    new events.Rule(this, "CloudTrailOrgEventsRule", {
      eventPattern: {
        source: ["aws.organizations"],
        detailType: ["AWS API Call via CloudTrail"],
        detail: {
          eventSource: ["organizations.amazonaws.com"],
          eventName: [
            "MoveAccount",
            "CreateAccount",
            "CloseAccount",
            "RemoveAccountFromOrganization",
          ],
        },
      },
      targets: [lambdaTarget],
    });

    // Rule 2: Native Organizations events
    new events.Rule(this, "NativeOrgEventsRule", {
      eventPattern: {
        source: ["aws.organizations"],
        detailType: ["AWS Organizations Event"],
        detail: {
          eventName: ["CreateAccountResult"],
        },
      },
      targets: [lambdaTarget],
    });

    // Rule 3: Scheduled heartbeat every 15 minutes
    new events.Rule(this, "HeartbeatScheduleRule", {
      schedule: events.Schedule.rate(cdk.Duration.minutes(15)),
      targets: [lambdaTarget],
    });
  }
}
