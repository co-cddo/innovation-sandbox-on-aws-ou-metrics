#!/usr/bin/env node
import * as cdk from "aws-cdk-lib";
import { OuMetricsStack } from "../lib/ou-metrics-stack.js";

const app = new cdk.App();

const ouIds = app.node.tryGetContext("ouIds") as
  | Record<string, string>
  | undefined;

const requiredKeys = [
  "Available",
  "Active",
  "Frozen",
  "CleanUp",
  "Quarantine",
  "Entry",
  "Exit",
] as const;

if (!ouIds || typeof ouIds !== "object") {
  throw new Error(
    "Missing required CDK context: ouIds. Ensure cdk.json contains ouIds map.",
  );
}

for (const key of requiredKeys) {
  if (!ouIds[key]) {
    throw new Error(`Missing required OU ID for: ${key}`);
  }
}

new OuMetricsStack(app, "OuMetricsStopGap", {
  env: {
    account: "955063685555",
    region: "us-east-1",
  },
  ouIds: ouIds as Record<(typeof requiredKeys)[number], string>,
});

app.synth();
