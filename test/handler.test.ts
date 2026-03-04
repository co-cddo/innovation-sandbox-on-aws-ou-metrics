import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockOrgsSend, mockCwSend } = vi.hoisted(() => {
  // Set env vars in hoisted block so they're available before module-level imports
  process.env.OU_IDS = JSON.stringify({
    Available: "ou-test-available",
    Active: "ou-test-active",
    Frozen: "ou-test-frozen",
    CleanUp: "ou-test-cleanup",
    Quarantine: "ou-test-quarantine",
    Entry: "ou-test-entry",
    Exit: "ou-test-exit",
  });
  process.env.METRIC_NAMESPACE = "InnovationSandbox/OUMetrics";

  return {
    mockOrgsSend: vi.fn(),
    mockCwSend: vi.fn(),
  };
});

vi.mock("@aws-sdk/client-organizations", () => {
  return {
    OrganizationsClient: vi.fn().mockImplementation(() => ({
      send: mockOrgsSend,
    })),
    paginateListAccountsForParent: vi.fn(),
    ListAccountsForParentCommand: vi.fn(),
  };
});

vi.mock("@aws-sdk/client-cloudwatch", () => {
  return {
    CloudWatchClient: vi.fn().mockImplementation(() => ({
      send: mockCwSend,
    })),
    PutMetricDataCommand: vi.fn().mockImplementation((input) => input),
  };
});

import { paginateListAccountsForParent } from "@aws-sdk/client-organizations";
import { handler } from "../lambda/handler.js";

const mockPaginator = vi.mocked(paginateListAccountsForParent);

function setupPaginator(countsPerOU: number[]) {
  let callIndex = 0;
  mockPaginator.mockImplementation(async function* () {
    const count = countsPerOU[callIndex++] ?? 0;
    const accounts = Array.from({ length: count }, (_, i) => ({
      Id: `${callIndex}-${i}`,
      Name: `Account-${callIndex}-${i}`,
    }));
    yield { Accounts: accounts };
  } as any);
}

describe("handler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCwSend.mockResolvedValue({});
  });

  it("queries all 7 OUs and publishes 8 metrics", async () => {
    // Available=10, Active=5, Frozen=2, CleanUp=1, Quarantine=3, Entry=0, Exit=0
    setupPaginator([10, 5, 2, 1, 3, 0, 0]);

    await handler({});

    // paginateListAccountsForParent called 7 times
    expect(mockPaginator).toHaveBeenCalledTimes(7);

    // PutMetricData called once
    expect(mockCwSend).toHaveBeenCalledTimes(1);

    const putCall = mockCwSend.mock.calls[0][0];
    expect(putCall.Namespace).toBe("InnovationSandbox/OUMetrics");
    expect(putCall.MetricData).toHaveLength(8);

    // Verify metric names
    const metricNames = putCall.MetricData.map(
      (m: { MetricName: string }) => m.MetricName,
    );
    expect(metricNames).toContain("AvailableAccounts");
    expect(metricNames).toContain("ActiveAccounts");
    expect(metricNames).toContain("FrozenAccounts");
    expect(metricNames).toContain("CleanUpAccounts");
    expect(metricNames).toContain("QuarantineAccounts");
    expect(metricNames).toContain("EntryAccounts");
    expect(metricNames).toContain("ExitAccounts");
    expect(metricNames).toContain("TotalManagedAccounts");

    // Verify total
    const totalMetric = putCall.MetricData.find(
      (m: { MetricName: string }) => m.MetricName === "TotalManagedAccounts",
    );
    expect(totalMetric.Value).toBe(21); // 10+5+2+1+3+0+0

    // Verify all metrics have Unit: "Count"
    for (const metric of putCall.MetricData) {
      expect(metric.Unit).toBe("Count");
    }
  });

  it("throws when Organizations API fails", async () => {
    mockPaginator.mockImplementation(async function* () {
      throw new Error("Organizations API error");
    } as any);

    await expect(handler({})).rejects.toThrow("Organizations API error");
  });

  it("throws when CloudWatch PutMetricData fails", async () => {
    setupPaginator([1, 1, 1, 1, 1, 1, 1]);
    mockCwSend.mockRejectedValue(new Error("CloudWatch API error"));

    await expect(handler({})).rejects.toThrow("CloudWatch API error");
  });

  it("publishes zero counts for empty OUs", async () => {
    setupPaginator([0, 0, 0, 0, 0, 0, 0]);

    await handler({});

    const putCall = mockCwSend.mock.calls[0][0];

    for (const metric of putCall.MetricData) {
      expect(metric.Value).toBe(0);
    }
  });
});
