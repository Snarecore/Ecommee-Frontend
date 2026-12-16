/**
 * One checkout attempt = one idempotency key = at most one order on the server.
 *
 * The attempt lives in sessionStorage so it survives a reload or a round trip to a payment
 * gateway in the same tab. It is bound to a fingerprint of what the customer is ordering: while
 * the fingerprint is unchanged every retry reuses the same key (and the same order, once one
 * exists); when the cart, address, coupon or payment method changes, a fresh attempt starts.
 */

const STORAGE_KEY = "bb_checkout_attempt_v1";
/** Online orders stay payable for 48h on the server; a much older attempt starts over. */
const ATTEMPT_TTL_MS = 12 * 60 * 60 * 1000;

export interface CheckoutAttemptOrder {
  /** Internal order id (UUID) used by payment endpoints. */
  id: string;
  /** Customer-facing order number, e.g. BB100001. */
  orderId?: string;
}

export interface CheckoutAttempt {
  idempotencyKey: string;
  fingerprint: string;
  createdAt: number;
  order?: CheckoutAttemptOrder;
  /** Set when the customer was sent to an external gateway; the cart is cleared only once the payment is confirmed. */
  awaitingGatewayPayment?: boolean;
}

export interface CheckoutIntent {
  items: Array<{ productId: string; size?: string; quantity: number }>;
  name: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  couponCode?: string;
  paymentMethod: string;
}

const generateKey = (): string => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  // Fallback for very old browsers: 128 bits from getRandomValues, formatted as hex.
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

const read = (): CheckoutAttempt | null => {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CheckoutAttempt;
    return parsed && typeof parsed.idempotencyKey === "string" && typeof parsed.fingerprint === "string" ? parsed : null;
  } catch {
    return null;
  }
};

const write = (attempt: CheckoutAttempt): void => {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(attempt));
  } catch {
    // Storage unavailable (private mode quota): the in-memory attempt still dedupes double clicks.
  }
};

/** Stable, order-independent description of what is being bought and where it goes. */
export const buildCheckoutFingerprint = (intent: CheckoutIntent): string => {
  const items = [...intent.items]
    .map((it) => ({ p: String(it.productId), s: it.size || "", q: Number(it.quantity) || 1 }))
    .sort((a, b) => a.p.localeCompare(b.p) || a.s.localeCompare(b.s));
  return JSON.stringify({
    items,
    name: intent.name.trim(),
    phone: intent.phone.trim(),
    email: intent.email.trim().toLowerCase(),
    address: intent.address.trim(),
    city: intent.city.trim().toLowerCase(),
    coupon: (intent.couponCode || "").trim().toUpperCase(),
    pay: intent.paymentMethod
  });
};

/** Returns the attempt for this intent, reusing the stored one when nothing changed. */
export const getOrStartCheckoutAttempt = (fingerprint: string): CheckoutAttempt => {
  const existing = read();
  const isFresh = existing && Date.now() - (existing.createdAt || 0) < ATTEMPT_TTL_MS;
  if (existing && isFresh && existing.fingerprint === fingerprint) return existing;
  const fresh: CheckoutAttempt = { idempotencyKey: generateKey(), fingerprint, createdAt: Date.now() };
  write(fresh);
  return fresh;
};

export const recordAttemptOrder = (attempt: CheckoutAttempt, order: CheckoutAttemptOrder): CheckoutAttempt => {
  const updated: CheckoutAttempt = { ...attempt, order };
  write(updated);
  return updated;
};

export const markAwaitingGatewayPayment = (attempt: CheckoutAttempt): void => {
  write({ ...attempt, awaitingGatewayPayment: true });
};

export const getCheckoutAttempt = (): CheckoutAttempt | null => read();

/** True when the given order (by internal id or order number) belongs to the stored attempt. */
export const isAttemptOrder = (attempt: CheckoutAttempt | null, orderRef: { id?: string; orderId?: string }): boolean => {
  if (!attempt?.order) return false;
  const refs = [orderRef.id, orderRef.orderId].filter(Boolean);
  return refs.includes(attempt.order.id) || (attempt.order.orderId ? refs.includes(attempt.order.orderId) : false);
};

export const clearCheckoutAttempt = (): void => {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // no-op
  }
};
