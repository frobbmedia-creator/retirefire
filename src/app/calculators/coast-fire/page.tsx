import type { Metadata } from "next";
import { CalculatorPageLayout } from "@/components/calculators/CalculatorPageLayout";
import { CALCULATOR_SEO } from "@/content/calculator-seo";
import { pageMeta } from "@/lib/seo";

const seo = CALCULATOR_SEO["coast-fire"];

export const metadata: Metadata = pageMeta(seo.path, {
  title: seo.metaTitle,
  description: seo.metaDescription,
  openGraph: {
    title: `${seo.metaTitle} · RetireFire`,
    description: seo.metaDescription,
  },
});

export default function CoastFirePage() {
  return (
    <CalculatorPageLayout
      title={seo.h1 ?? seo.title}
      description={seo.lede ?? seo.description}
      sharePath={seo.path}
      tools={["coast", "fire"]}
      seo={seo}
      afterCalculator={
        <section className="mt-10">
          <p className="mb-3 text-center text-sm text-zinc-400">
            Watch: The Number You Already Hit — The Withdrawal Years, Episode 1.
          </p>
          <div className="mx-auto aspect-[9/16] w-full max-w-[360px] overflow-hidden rounded-2xl">
            <iframe
              className="h-full w-full"
              src="https://www.youtube-nocookie.com/embed/jSYU2uGq-0o"
              title="The Number You Already Hit — The Withdrawal Years, Episode 1"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              loading="lazy"
            />
          </div>
        </section>
      }
      assumptionsHeading="Which assumptions does this calculator use?"
      failureModesOverrides={{
        sequence: {
          body: "A coast number is a decades-long compounding bet. If real returns run below the assumed rate across a 20–30 year runway, the portfolio can land far short of the full FIRE target — re-run the number at 3%, 4%, and 5% real to see the spread.",
        },
        lifestyle: {
          body: "Coast plans assume you keep working to cover spending. A job loss, health issue, or forced career break turns “no more saving needed” into “no income at all” — keep an emergency fund outside the coast math.",
        },
      }}
    />
  );
}
