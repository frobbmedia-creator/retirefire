import type { ISql } from "postgres";
import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { getPriceId, type PlanId } from "@/lib/stripe/config";
import { getStripe } from "@/lib/stripe/client";
import { qualifyRecurringSubscription } from "@/lib/stripe/recurring";

export type StoredEntitlement = {
  plan: PlanId;
  status: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  stripe_checkout_session_id: string | null;
  current_period_end: Date | null;
};

const ACTIVE = ["active", "trialing", "paid", "lifetime"];

export async function activeEntitlements(userId: string) {
  const rows = await db()<StoredEntitlement[]>`
    SELECT plan, status, stripe_customer_id, stripe_subscription_id, stripe_checkout_session_id, current_period_end
    FROM entitlements WHERE user_id = ${userId} AND (
      (plan = 'report' AND status IN ${db()(ACTIVE)}) OR
      (plan IN ('monthly', 'annual') AND status IN ('active', 'trialing') AND
        stripe_customer_id IS NOT NULL AND stripe_subscription_id IS NOT NULL AND
        stripe_checkout_session_id IS NOT NULL AND current_period_end > now())
    ) ORDER BY created_at DESC
  `;
  const qualified: StoredEntitlement[] = [];
  const recurringEnds = new Map<StoredEntitlement, number>();
  for (const row of rows) {
    if (row.plan === "report") {
      if (ACTIVE.includes(row.status)) qualified.push(row);
      continue;
    }
    const storedEnd = row.current_period_end?.getTime() ?? NaN;
    if ((row.plan !== "monthly" && row.plan !== "annual") || !["active", "trialing"].includes(row.status) ||
      !row.stripe_customer_id || !row.stripe_subscription_id || !row.stripe_checkout_session_id ||
      !Number.isFinite(storedEnd) || storedEnd <= Date.now()) continue;
    try {
      const subscription = await getStripe().subscriptions.retrieve(row.stripe_subscription_id);
      const current = qualifyRecurringSubscription(subscription, {
        subscriptionId: row.stripe_subscription_id, customerId: row.stripe_customer_id,
        userId, plan: row.plan, priceId: getPriceId(row.plan),
      });
      if (current) {
        const end = Math.min(storedEnd, current.currentPeriodEnd.getTime());
        if (end > Date.now()) {
          recurringEnds.set(row, end);
          qualified.push(row);
        }
      }
    } catch {
      // A failed current-subscription read cannot establish recurring access.
    }
  }
  const finalNow = Date.now();
  return qualified.filter((row) => row.plan === "report" || (recurringEnds.get(row) ?? -Infinity) > finalNow);
}

export async function hasProAccess(userId: string) {
  return (await activeEntitlements(userId)).length > 0;
}

export async function upsertCheckoutEntitlement(input: {
  userId: string; plan: PlanId; status: string; sessionId: string;
  customerId?: string | null; subscriptionId?: string | null; currentPeriodEnd?: Date | null;
}, executor: ISql) {
  const rows = await executor<Array<{ user_id: string }>>`
    INSERT INTO entitlements (id, user_id, plan, status, stripe_customer_id, stripe_subscription_id, stripe_checkout_session_id, current_period_end)
    VALUES (${randomUUID()}, ${input.userId}, ${input.plan}, ${input.status}, ${input.customerId ?? null}, ${input.subscriptionId ?? null}, ${input.sessionId}, ${input.currentPeriodEnd ?? null})
    ON CONFLICT (stripe_checkout_session_id) DO UPDATE SET
      plan = EXCLUDED.plan, status = EXCLUDED.status,
      stripe_customer_id = COALESCE(EXCLUDED.stripe_customer_id, entitlements.stripe_customer_id),
      stripe_subscription_id = COALESCE(EXCLUDED.stripe_subscription_id, entitlements.stripe_subscription_id),
      current_period_end = COALESCE(EXCLUDED.current_period_end, entitlements.current_period_end), updated_at = now()
    WHERE entitlements.user_id = EXCLUDED.user_id
    RETURNING user_id
  `;
  if (!rows.length) throw new Error("Checkout entitlement owner conflict.");
}
