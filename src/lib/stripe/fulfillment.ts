import type Stripe from "stripe";
import type { ISql } from "postgres";
import { db } from "@/lib/db";
import { upsertCheckoutEntitlement } from "@/lib/entitlements";
import { getStripe } from "@/lib/stripe/client";
import { STRIPE_PLANS, getPriceId, type PlanId } from "@/lib/stripe/config";
import { stripeObjectId, qualifyRecurringSubscription } from "@/lib/stripe/recurring";
import { isCheckoutSessionId } from "@/lib/stripe/activation";

const READ_OPTIONS = { timeout: 5000, maxNetworkRetries: 0 };
type Result = { applied: boolean; duplicate?: boolean; ignored?: boolean };

async function currentRead<T>(read: () => Promise<T>): Promise<T> {
  const start = performance.now();
  const value = await read();
  const elapsed = performance.now() - start;
  if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed >= READ_OPTIONS.timeout) {
    throw new Error("Provider read timed out.");
  }
  return value;
}

async function transaction(effect: (tx: ISql) => Promise<boolean>, event?: { id: string; type: string }): Promise<Result> {
  return db().begin(async (tx) => {
    await tx`SET LOCAL lock_timeout = '5s'`;
    await tx`SET LOCAL statement_timeout = '10s'`;
    await tx`SET LOCAL idle_in_transaction_session_timeout = '20s'`;
    if (event) {
      const claimed = await tx<Array<{ event_id: string }>>`
        INSERT INTO stripe_webhook_events (event_id, event_type)
        VALUES (${event.id}, ${event.type}) ON CONFLICT (event_id) DO NOTHING RETURNING event_id
      `;
      if (!claimed.length) return { applied: false, duplicate: true };
    }
    await tx`LOCK TABLE entitlements IN SHARE ROW EXCLUSIVE MODE`;
    return { applied: await effect(tx) };
  });
}

async function checkout(tx: ISql, sessionId: string, expectedUserId?: string) {
  if (!isCheckoutSessionId(sessionId)) return false;
  const stripe = getStripe();
  const session = await currentRead(() => stripe.checkout.sessions.retrieve(sessionId, {}, READ_OPTIONS));
  const plan = session.metadata?.plan as PlanId | undefined;
  const userId = session.metadata?.user_id;
  if (session.id !== sessionId || !plan || !Object.hasOwn(STRIPE_PLANS, plan) ||
    session.metadata?.product !== "retirefire_pro" ||
    typeof userId !== "string" || !userId || session.client_reference_id !== userId ||
    (expectedUserId !== undefined && userId !== expectedUserId) ||
    !["paid", "no_payment_required"].includes(session.payment_status)) return false;
  const customerId = stripeObjectId(session.customer);
  const subscriptionId = stripeObjectId(session.subscription);
  let status = plan === "report" ? "lifetime" : "active";
  let currentPeriodEnd: Date | undefined;
  if (plan !== "report") {
    if (!customerId || !subscriptionId) return false;
    const sub = await currentRead(() => stripe.subscriptions.retrieve(subscriptionId, {}, READ_OPTIONS));
    const qualified = qualifyRecurringSubscription(sub, {
      subscriptionId, customerId, userId, plan, priceId: getPriceId(plan), livemode: session.livemode,
    });
    if (!qualified) return false;
    status = qualified.status;
    currentPeriodEnd = qualified.currentPeriodEnd;
  }
  await upsertCheckoutEntitlement({ userId, plan, status, sessionId, customerId, subscriptionId, currentPeriodEnd }, tx);
  return true;
}

async function subscription(tx: ISql, subscriptionId: string) {
  if (!/^sub_[A-Za-z0-9_]+$/.test(subscriptionId)) return false;
  const sub = await currentRead(() => getStripe().subscriptions.retrieve(subscriptionId, {}, READ_OPTIONS));
  const customerId = stripeObjectId(sub.customer), userId = sub.metadata?.user_id, plan = sub.metadata?.plan;
  if (sub.id !== subscriptionId || !customerId || typeof userId !== "string" || !userId ||
    sub.metadata?.product !== "retirefire_pro" || (plan !== "monthly" && plan !== "annual")) return false;
  let currentPeriodEnd: Date | null = null;
  if (sub.status === "active" || sub.status === "trialing") {
    const qualified = qualifyRecurringSubscription(sub, { subscriptionId, customerId, userId, plan, priceId: getPriceId(plan) });
    if (!qualified) return false;
    currentPeriodEnd = qualified.currentPeriodEnd;
  } else if (!["canceled", "past_due", "unpaid", "incomplete", "incomplete_expired", "paused"].includes(sub.status)) {
    return false;
  }
  const updated = await tx<Array<{ id: string }>>`
    UPDATE entitlements SET status = ${sub.status}, current_period_end = ${currentPeriodEnd}, updated_at = now()
    WHERE stripe_subscription_id = ${subscriptionId} AND stripe_customer_id = ${customerId}
      AND user_id = ${userId} AND plan = ${plan} AND plan IN ('monthly', 'annual')
      AND stripe_checkout_session_id IS NOT NULL
    RETURNING id
  `;
  return updated.length > 0;
}

export async function fulfillCheckoutForUser(sessionId: string, userId: string) {
  if (!userId) return { applied: false };
  return transaction((tx) => checkout(tx, sessionId, userId));
}

export async function applyStripeWebhookEvent(event: Stripe.Event): Promise<Result> {
  if (typeof event.id !== "string" || !event.id) throw new Error("Invalid event reference.");
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
    case "checkout.session.async_payment_failed": {
      const sessionId = (event.data.object as Stripe.Checkout.Session).id;
      return transaction((tx) => checkout(tx, sessionId), event);
    }
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const subscriptionId = (event.data.object as Stripe.Subscription).id;
      return transaction((tx) => subscription(tx, subscriptionId), event);
    }
    default:
      return { applied: false, ignored: true };
  }
}
