import { getApiBaseUrl } from '@/config/env';

/**
 * Incomplete Checkout Tracker for Storefront
 * Securely maintains session token and tracks customer intent without blocking UI.
 */

const SESSION_STORAGE_KEY = 'bb_checkout_session_token';

export function getOrCreateCheckoutSessionToken(): string {
    if (typeof window === 'undefined') return '';
    try {
        let token = sessionStorage.getItem(SESSION_STORAGE_KEY);
        if (!token) {
            token = typeof crypto !== 'undefined' && crypto.randomUUID
                ? crypto.randomUUID()
                : 'sess_' + Math.random().toString(36).substring(2, 15) + Date.now().toString(36);
            sessionStorage.setItem(SESSION_STORAGE_KEY, token);
        }
        return token;
    } catch {
        return '';
    }
}

export function clearCheckoutSessionToken(): void {
    if (typeof window === 'undefined') return;
    try {
        sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
        // no-op
    }
}

export interface TrackCheckoutParams {
    name?: string;
    phone?: string;
    email?: string;
    address?: string;
    city?: string;
    items: Array<{ productId: string; size?: string; quantity: number }>;
    source?: string;
}

const TRACK_DEBOUNCE_MS = 1500;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * A draft is only worth recovering once the customer has typed a complete, valid mobile number:
 * that is the field the store needs to follow up, and it keeps half-typed input off the server.
 * The checkout form tells the customer that these details are saved.
 */
const isTrackable = (params: TrackCheckoutParams): boolean =>
    Array.isArray(params.items) && params.items.length > 0 && isValidBDMobile(params.phone);

export function isValidBDMobile(phone?: string): boolean {
    const cleaned = (phone || '').replace(/[\s\-()]/g, '');
    return /^(?:\+?880|0)?1[3-9]\d{8}$/.test(cleaned);
}

export function trackCheckoutDraft(params: TrackCheckoutParams): void {
    if (typeof window === 'undefined') return;
    if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
    }
    if (!isTrackable(params)) return;

    const sessionToken = getOrCreateCheckoutSessionToken();
    if (!sessionToken) return;

    debounceTimer = setTimeout(() => {
        debounceTimer = null;
        sendTrackPayload(sessionToken, params, false);
    }, TRACK_DEBOUNCE_MS);
}

/** Sends a pending draft immediately (e.g. when the page is being hidden). */
export function flushCheckoutDraft(params: TrackCheckoutParams): void {
    if (typeof window === 'undefined') return;
    if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
    }
    if (!isTrackable(params)) return;

    const sessionToken = getOrCreateCheckoutSessionToken();
    if (sessionToken) sendTrackPayload(sessionToken, params, true);
}

/** Drops a scheduled draft, e.g. once the order has been placed. */
export function cancelPendingCheckoutDraft(): void {
    if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
    }
}

function sendTrackPayload(sessionToken: string, params: TrackCheckoutParams, keepalive: boolean): void {
    const payload = {
        sessionToken,
        customer: {
            name: params.name?.trim() || undefined,
            phone: params.phone?.trim() || undefined,
            email: params.email?.trim() || undefined,
            address: params.address?.trim() || undefined,
            city: params.city?.trim() || undefined,
        },
        items: params.items.map((it) => ({
            productId: it.productId,
            size: it.size || undefined,
            quantity: it.quantity || 1,
        })),
        source: params.source || window.location.pathname,
    };

    // Same base URL and cookie handling as every other API call, so a signed-in customer's
    // draft is linked to their account. keepalive lets the request finish while the page unloads.
    fetch(`${getApiBaseUrl()}/incomplete-checkouts/track`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
        keepalive,
    }).catch(() => {
        // Best effort: tracking must never block or break checkout.
    });
}
