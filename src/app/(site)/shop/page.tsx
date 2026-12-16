import type { Metadata } from "next";
import Shop from "@/views/shop";
import { getApiBaseUrl } from "@/config/env";
import { buildProductListUrl, toSearchParams } from "@/utils/shop-query";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const BASE_TITLE = "Shop Products | Fashion Time";
const BASE_DESCRIPTION = "Browse our exclusive collection of clothing, fashion apparel, and accessories on Fashion Time.";

export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  const params = toSearchParams(await searchParams);
  const page = parseInt(params.get("pageNumber") || "1", 10) || 1;
  return {
    title: page > 1 ? `Shop Products – Page ${page} | Fashion Time` : BASE_TITLE,
    description: BASE_DESCRIPTION,
    // Filtered/sorted variants point search engines at the plain listing.
    alternates: { canonical: page > 1 ? `/shop?pageNumber=${page}` : "/shop" },
  };
}

/**
 * First page of products fetched on the server, so the HTML that crawlers (and slow phones) get
 * already contains the product grid. Cached for 2 minutes per URL. A failure just falls back to
 * the client fetch.
 */
async function getInitialProducts(apiPath: string): Promise<unknown | undefined> {
  try {
    const res = await fetch(`${getApiBaseUrl()}/${apiPath}`, { next: { revalidate: 120 } });
    if (!res.ok) return undefined;
    const json = await res.json();
    return json?.statusCode === 200 && json?.data ? json : undefined;
  } catch {
    return undefined;
  }
}

export default async function ShopPage({ searchParams }: { searchParams: SearchParams }) {
  const apiPath = buildProductListUrl(toSearchParams(await searchParams));
  const initialData = await getInitialProducts(apiPath);
  return <Shop initialData={initialData} initialUrl={apiPath} />;
}
