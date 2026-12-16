import type { Metadata } from "next";
import Link from "next/link";
import { currentUser } from "@/lib/auth";
import { isCheckoutSessionId } from "@/lib/stripe/activation";
import { SupportEmailLink } from "@/components/support/SupportEmailLink";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta("/pro/success", {
  title: "Activate your purchase",
  robots: { index: false, follow: false },
});

type Props = { searchParams: Promise<{ session_id?: string | string[] }> };

export default async function ProSuccessPage({ searchParams }: Props) {
  const value = (await searchParams).session_id;
  const sessionId = isCheckoutSessionId(value) ? value : null;
  const user = sessionId ? await currentUser().catch(() => null) : null;
  const returnTo = sessionId ? `/pro/success?session_id=${encodeURIComponent(sessionId)}` : "/account";
  const login = `/account/login?returnTo=${encodeURIComponent(returnTo)}`;

  return (
    <main className="mx-auto flex max-w-2xl flex-col items-center px-4 py-20 text-center sm:px-6">
      <h1 className="text-4xl font-semibold tracking-tight text-zinc-50">Activate your purchase</h1>
      {sessionId && user ? (
        <>
          <p className="mt-5 text-lg text-zinc-400">Continue with {user.email}.</p>
          <form action="/api/stripe/activate" method="post" className="mt-7">
            <input type="hidden" name="intent" value="activate" />
            <input type="hidden" name="session_id" value={sessionId} />
            <button type="submit" className="rounded-xl bg-emerald-500 px-6 py-3 font-semibold text-zinc-950">Activate access</button>
          </form>
        </>
      ) : sessionId ? (
        <>
          <p className="mt-5 text-lg text-zinc-400">Sign in to continue with your purchase.</p>
          <Link href={login} className="mt-7 rounded-xl bg-emerald-500 px-6 py-3 font-semibold text-zinc-950">Sign in</Link>
        </>
      ) : (
        <p className="mt-5 text-lg text-zinc-400">Open your account to review your purchases.</p>
      )}
      <Link href="/account" className="mt-7 text-zinc-300 underline underline-offset-4">Your account</Link>
      <p className="mt-6 text-sm text-zinc-500">Need purchase help? Email <SupportEmailLink className="text-emerald-400 hover:text-emerald-300" />.</p>
    </main>
  );
}
