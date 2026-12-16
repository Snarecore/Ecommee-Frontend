import apiConfig from "@/config/api.json";

/** Products per shop page. Shared so the server render and the client ask for the same page. */
export const SHOP_PAGE_SIZE = 12;

type ParamReader = { get(name: string): string | null; entries(): IterableIterator<[string, string]> };

/**
 * The product-list API path for the shop's URL parameters. The server page and the client view
 * both build it here, so the server-rendered first page is reused by the client (same query key)
 * instead of being fetched twice.
 */
export function buildProductListUrl(params: ParamReader): string {
  const entries = Array.from(params.entries());
  const categoryEntry = entries.find(([key]) => key.endsWith("CategoryId"));
  const page = Math.max(1, parseInt(params.get("pageNumber") || "1", 10) || 1);

  let url = `${apiConfig.site.productListUrl}?page=${page}&limit=${SHOP_PAGE_SIZE}`;
  if (categoryEntry && categoryEntry[1]) url += `&${categoryEntry[0]}=${encodeURIComponent(categoryEntry[1])}`;
  for (const key of ["minPrice", "maxPrice", "inStockOnly", "discountOnly", "sortBy"]) {
    const value = params.get(key);
    if (value) url += `&${key}=${encodeURIComponent(value)}`;
  }
  return url;
}

/** URLSearchParams from Next's `searchParams` object (server components). */
export function toSearchParams(raw: Record<string, string | string[] | undefined>): URLSearchParams {
  const out = new URLSearchParams();
  for (const [key, value] of Object.entries(raw || {})) {
    if (typeof value === "string") out.set(key, value);
    else if (Array.isArray(value) && value[0]) out.set(key, value[0]);
  }
  return out;
}
