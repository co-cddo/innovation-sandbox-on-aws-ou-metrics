import {
  OrganizationsClient,
  paginateListAccountsForParent,
} from "@aws-sdk/client-organizations";
import {
  CloudWatchClient,
  PutMetricDataCommand,
} from "@aws-sdk/client-cloudwatch";

const orgsClient = new OrganizationsClient({ region: "us-east-1" });
const cwClient = new CloudWatchClient({ region: "us-east-1" });

const ouIdsRaw = process.env.OU_IDS;
const metricNamespace = process.env.METRIC_NAMESPACE;

if (!ouIdsRaw) {
  throw new Error("Missing required environment variable: OU_IDS");
}
if (!metricNamespace) {
  throw new Error("Missing required environment variable: METRIC_NAMESPACE");
}

let ouIds: Record<string, string>;
try {
  ouIds = JSON.parse(ouIdsRaw);
} catch {
  throw new Error(`Failed to parse OU_IDS environment variable: ${ouIdsRaw}`);
}

async function countAccountsInOU(parentId: string): Promise<number> {
  let count = 0;
  for await (const page of paginateListAccountsForParent(
    { client: orgsClient },
    { ParentId: parentId },
  )) {
    count += page.Accounts?.length ?? 0;
  }
  return count;
}

export async function handler(event: unknown): Promise<void> {
  try {
    const entries = Object.entries(ouIds);
    const results = await Promise.all(
      entries.map(async ([ouName, ouId]) => ({
        ouName,
        count: await countAccountsInOU(ouId),
      })),
    );

    const counts: Record<string, number> = {};
    let total = 0;
    for (const { ouName, count } of results) {
      counts[ouName] = count;
      total += count;
    }

    const now = new Date();

    await cwClient.send(
      new PutMetricDataCommand({
        Namespace: metricNamespace,
        MetricData: [
          ...Object.entries(counts).map(([ouName, count]) => ({
            MetricName: `${ouName}Accounts`,
            Value: count,
            Unit: "Count" as const,
            Timestamp: now,
          })),
          {
            MetricName: "TotalManagedAccounts",
            Value: total,
            Unit: "Count" as const,
            Timestamp: now,
          },
        ],
      }),
    );

    console.log("OU account counts:", JSON.stringify({ ...counts, Total: total }));
  } catch (error) {
    console.error("Failed to publish OU metrics:", error);
    throw error;
  }
}
