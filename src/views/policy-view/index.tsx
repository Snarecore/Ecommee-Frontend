import { connection } from "next/server";
import apiConfig from "@/config/api.json";
import { getApiBaseUrl } from "@/config/env";
import { sanitizeHTML } from "@/utils/sanitize-utils";

const pageTitles = {
  "privacy-policy": "Privacy Policy",
  "refund-return-policy": "Refund & Return Policy",
  "terms-conditions": "Terms & Conditions",
  "shipping-delivery-policy": "Shipping & Delivery Policy",
  "about-us": "About Us",
  "services": "Services",
  "vendor-agreement": "Vendor Agreement",
  "accessibility": "Accessibility",
  "community-guideline": "Community Guidelines",
  "community-ip-policy": "Community IP Policy",
  "cookie-policy": "Cookie Policy"
} as const;

type PolicySlug = keyof typeof pageTitles;

async function loadPolicy(slug: PolicySlug) {
  try {
    const response = await fetch(`${getApiBaseUrl()}/${apiConfig.site.policyUrl}/${slug}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { data } = await response.json();
    if (data === null) return null;
    if (data?.slug !== slug || typeof data.title !== "string" || typeof data.description !== "string") {
      throw new Error("Unexpected policy response");
    }
    return { title: data.title as string, html: sanitizeHTML(data.description) };
  } catch (error) {
    console.error(`Could not load policy ${slug}`, error);
    return undefined;
  }
}

export default async function PolicyView({ slug }: { slug: PolicySlug }) {
  await connection();
  const page = await loadPolicy(slug);
  return (
    <article className="mx-auto max-w-4xl px-5 py-10 leading-7 text-gray-800 dark:text-gray-100">
      <h1 className="mb-6 text-3xl font-bold">{page?.title || pageTitles[slug]}</h1>
      {page?.html ? (
        <div className="dangerous-html break-words" dangerouslySetInnerHTML={{ __html: page.html }} />
      ) : (
        <div role="status">
          <p>{page === undefined ? "We couldn’t load this page." : "This page hasn’t been published yet."}</p>
          {page === undefined && <a className="mr-4 underline" href={`/${slug}`}>Try again</a>}
          <a className="underline" href="/contact-us">Contact us</a>
        </div>
      )}
    </article>
  );
}
