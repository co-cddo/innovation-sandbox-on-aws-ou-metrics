import { describe, it, expect } from "vitest";
import * as cdk from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { OuMetricsStack } from "../lib/ou-metrics-stack.js";

const testOuIds = {
  Available: "ou-test-available",
  Active: "ou-test-active",
  Frozen: "ou-test-frozen",
  CleanUp: "ou-test-cleanup",
  Quarantine: "ou-test-quarantine",
  Entry: "ou-test-entry",
  Exit: "ou-test-exit",
};

describe("OuMetricsStack", () => {
  const app = new cdk.App();
  const stack = new OuMetricsStack(app, "TestStack", {
    env: { account: "123456789012", region: "us-east-1" },
    ouIds: testOuIds,
  });
  const template = Template.fromStack(stack);

  it("creates a Lambda function with reserved concurrency", () => {
    template.resourceCountIs("AWS::Lambda::Function", 1);
    template.hasResourceProperties("AWS::Lambda::Function", {
      Runtime: "nodejs22.x",
      Architectures: ["arm64"],
      MemorySize: 256,
      Timeout: 60,
      ReservedConcurrentExecutions: 1,
    });
  });

  it("creates 3 EventBridge rules", () => {
    template.resourceCountIs("AWS::Events::Rule", 3);
  });

  it("has IAM policy with organizations and cloudwatch permissions", () => {
    template.hasResourceProperties("AWS::IAM::Policy", {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: "organizations:ListAccountsForParent",
            Effect: "Allow",
            Resource: "*",
          }),
          Match.objectLike({
            Action: "cloudwatch:PutMetricData",
            Effect: "Allow",
            Resource: "*",
          }),
        ]),
      },
    });
  });

  it("matches snapshot", () => {
    expect(template.toJSON()).toMatchSnapshot();
  });
});
