import { getBackendOrigin } from "@/config/env";

type DiscountType = "NONE" | "PERCENT" | "PERCENTAGE" | "FLAT" | string;

export function finalPrice({
    price,
    discountType,
    discountAmount = 0,
    sellingPrice,
    pricing
}: {
    price: number;
    discountType?: DiscountType | null;
    discountAmount?: number;
    sellingPrice?: number | null;
    pricing?: { sellingPrice?: number | null } | null;
}): number {
    // Prefer authoritative backend-calculated selling price to prevent double rounding.
    const backendSellingPrice =
        pricing?.sellingPrice !== undefined && pricing?.sellingPrice !== null
            ? Number(pricing.sellingPrice)
            : sellingPrice !== undefined && sellingPrice !== null
              ? Number(sellingPrice)
              : NaN;
    if (Number.isFinite(backendSellingPrice) && backendSellingPrice >= 0) {
        return Math.max(0, Math.round((backendSellingPrice + Number.EPSILON) * 100) / 100);
    }

    const originalPrice = Number(price) || 0;
    const discountPrice = Number(discountAmount) || 0;

    let result = originalPrice;
    const normalizedType = (discountType || "").trim().toUpperCase();

    if (normalizedType === "PERCENT" || normalizedType.includes("PERCENTAGE")) {
        const clampValue = Math.min(Math.max(discountPrice, 0), 100);
        result = originalPrice * (1 - clampValue / 100);
    } else if (normalizedType === "FLAT" || normalizedType.includes("FIXED") || normalizedType.includes("AMOUNT")) {
        result = originalPrice - Math.max(discountPrice, 0);
    }

    return Math.max(0, Math.round((result + Number.EPSILON) * 100) / 100);
}

const DEFAULT_PLACEHOLDER = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

export function formatImageUrl(url?: string | null | any): string {
    if (!url) return DEFAULT_PLACEHOLDER;
    if (typeof url !== "string") return DEFAULT_PLACEHOLDER;
    
    let trimmed = url.trim();
    if (!trimmed) return DEFAULT_PLACEHOLDER;

    if (trimmed.startsWith("data:")) {
        return trimmed;
    }

    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
        try {
            const parsed = JSON.parse(trimmed);
            if (Array.isArray(parsed) && parsed.length > 0) {
                return formatImageUrl(parsed[0]);
            }
            if (parsed && typeof parsed === "object" && parsed.url) {
                return formatImageUrl(parsed.url);
            }
            return DEFAULT_PLACEHOLDER;
        } catch {
            return DEFAULT_PLACEHOLDER;
        }
    }

    // Determine backend origin from authoritative environment config
    const apiOrigin = getBackendOrigin();

    // Replace legacy localhost server host in production if backend is hosted remotely
    if (trimmed.startsWith("http://localhost:5000") || trimmed.startsWith("http://127.0.0.1:5000")) {
        if (apiOrigin && !apiOrigin.includes("localhost")) {
            trimmed = trimmed.replace(/^http:\/\/(localhost|127\.0\.0\.1):5000/, apiOrigin);
        }
    }

    // Handle relative image paths (e.g., uploads/abc.jpg or /uploads/abc.jpg)
    if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
        const cleanPath = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
        if (apiOrigin) {
            return `${apiOrigin}${cleanPath}`;
        }
        return cleanPath;
    }

    return trimmed;
}

export function getYouTubeEmbedUrl(url?: string | null): string | null {
    if (!url || typeof url !== "string") return null;
    const trimmed = url.trim();
    if (!trimmed) return null;
    const regExp = /(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?|shorts|live)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/;
    const match = trimmed.match(regExp);
    if (match && match[1]) {
        return `https://www.youtube-nocookie.com/embed/${match[1]}?rel=0`;
    }
    return null;
}

export function isDirectVideoFile(url?: string | null): boolean {
    if (!url || typeof url !== "string") return false;
    const clean = url.trim().toLowerCase().split("?")[0];
    return clean.endsWith(".mp4") || clean.endsWith(".webm") || clean.endsWith(".ogg") || clean.endsWith(".mov");
}

