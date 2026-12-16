import type Stripe from "stripe";
import type { PlanId } from "@/lib/stripe/config";

type RecurringPlan = Exclude<PlanId, "report">;
export function stripeObjectId(value: unknown): string | undefined {
  if (typeof value === "string" && value) return value;
  if (value && typeof value === "object" && "id" in value &&
    typeof value.id === "string" && value.id && !("deleted" in value && value.deleted)) return value.id;
  return undefined;
}

export function qualifyRecurringSubscription(subscription: Stripe.Subscription, expected: {
  subscriptionId: string; customerId: string; userId: string; plan: RecurringPlan;
  priceId: string | undefined; livemode?: boolean;
}, now = Date.now()) {
  if (!expected.subscriptionId || !expected.customerId || !expected.userId || !expected.priceId ||
    subscription.id !== expected.subscriptionId || stripeObjectId(subscription.customer) !== expected.customerId ||
    subscription.metadata?.user_id !== expected.userId || subscription.metadata?.product !== "retirefire_pro" ||
    subscription.metadata?.plan !== expected.plan || !["active", "trialing"].includes(subscription.status) ||
    subscription.ended_at != null || subscription.pause_collection != null || subscription.pending_update != null ||
    (typeof expected.livemode === "boolean" && subscription.livemode !== expected.livemode)) return null;
  const items = subscription.items;
  if (!items || items.has_more !== false || items.data.length !== 1) return null;
  const item = items.data[0];
  if (Object.prototype.hasOwnProperty.call(item, "deleted") || item.subscription !== expected.subscriptionId || item.quantity !== 1 ||
    item.price?.id !== expected.priceId || item.price.type !== "recurring" ||
    item.price.recurring?.interval !== (expected.plan === "monthly" ? "month" : "year") ||
    item.price.recurring.interval_count !== 1) return null;
  const start = item.current_period_start, end = item.current_period_end;
  const validTime = (value: number) => Number.isSafeInteger(value) && value > 0 && value * 1000 <= 8640000000000000;
  if (!Number.isFinite(now) || !validTime(start) || !validTime(end) || start >= end ||
    start * 1000 > now || end * 1000 <= now) return null;
  let effectiveEnd = end;
  if (subscription.status === "trialing") {
    if (subscription.trial_end == null || !validTime(subscription.trial_end)) return null;
    effectiveEnd = Math.min(effectiveEnd, subscription.trial_end);
  }
  if (subscription.cancel_at != null) {
    if (!validTime(subscription.cancel_at)) return null;
    effectiveEnd = Math.min(effectiveEnd, subscription.cancel_at);
  }
  if (effectiveEnd * 1000 <= now) return null;
  return { status: subscription.status, currentPeriodEnd: new Date(effectiveEnd * 1000) };
}
