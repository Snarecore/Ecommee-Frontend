/**
 * Returns `target` only if it is a same-origin path, otherwise `fallback`.
 *
 * A plain `startsWith("/") && !startsWith("//")` check is not enough: browsers treat `/\evil.com`
 * as `//evil.com`, strip tabs/newlines from URLs, and accept encoded variants. So the value is
 * resolved against a dummy origin with the URL parser (the same rules the browser will use) and
 * must stay on that origin.
 */
export function getSafeRedirectPath(target: string | null | undefined, fallback = "/"): string {
  if (!target) return fallback;

  const value = target.trim();
  // Must be an absolute path; reject backslashes and control characters outright.
  // eslint-disable-next-line no-control-regex
  if (!value.startsWith("/") || /[\\\u0000-\u001f\u007f]/.test(value)) return fallback;

  try {
    const base = "https://redirect-check.invalid";
    const resolved = new URL(value, base);
    if (resolved.origin !== base) return fallback;
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return fallback;
  }
}
