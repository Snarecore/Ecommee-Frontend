import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import apiConfig from "../config/api.json";
import { getUserToken } from "./useApi";
import { postData } from "../services/api-service";

export interface OrderPreviewLineItem {
  productId: string;
  quantity: number;
  size?: string;
}

export interface OrderPreviewCalculatedItem {
  productId: string;
  productName?: string;
  productImage?: string;
  basePrice: number;
  unitPrice: number;
  quantity: number;
  itemSubtotal: number;
  size?: string;
  purchasable?: boolean;
  unavailableCode?: string | null;
  unavailableReason?: string | null;
}

export interface OrderPreviewUnavailableItem {
  productId: string;
  size?: string;
  code?: string;
  message?: string;
}

export interface UseOrderPreviewParams {
  items: OrderPreviewLineItem[];
  city?: string;
  couponCode?: string;
  phone?: string;
  enabled?: boolean;
  onUnavailableItems?: (items: OrderPreviewUnavailableItem[]) => void;
}

export interface OrderPreviewResult {
  items: OrderPreviewCalculatedItem[];
  calculatedItems: OrderPreviewCalculatedItem[];
  serverItemPrices: Record<string, { basePrice: number; unitPrice: number; itemSubtotal: number }>;
  subtotal: number | null;
  deliveryCharge: number;
  merchandiseDiscountAmount: number;
  shippingDiscountAmount: number;
  discountAmount: number;
  totalAmount: number | null;
  canCheckout: boolean;
  unavailableItems: OrderPreviewUnavailableItem[];
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
}

/**
 * Normalizes order preview item lines from the backend's canonical `items` field,
 * with a fallback for legacy `calculatedItems` payloads.
 */
export function normalizeOrderPreviewItems(data: any): OrderPreviewCalculatedItem[] {
  if (Array.isArray(data?.items)) return data.items;
  if (Array.isArray(data?.calculatedItems)) return data.calculatedItems;
  return [];
}

/**
 * Shared authoritative order/cart preview hook (Backend SSOT).
 * - Ignores stale out-of-order responses using a monotonic request id.
 * - Revalidates automatically when the customer returns to the browser tab.
 */
export function useOrderPreview({
  items,
  city,
  couponCode,
  phone,
  enabled = true,
  onUnavailableItems,
}: UseOrderPreviewParams): OrderPreviewResult {
  const [calculatedItems, setCalculatedItems] = useState<OrderPreviewCalculatedItem[]>([]);
  const [subtotal, setSubtotal] = useState<number | null>(null);
  const [deliveryCharge, setDeliveryCharge] = useState<number>(0);
  const [merchandiseDiscountAmount, setMerchandiseDiscountAmount] = useState<number>(0);
  const [shippingDiscountAmount, setShippingDiscountAmount] = useState<number>(0);
  const [discountAmount, setDiscountAmount] = useState<number>(0);
  const [totalAmount, setTotalAmount] = useState<number | null>(null);
  const [canCheckout, setCanCheckout] = useState<boolean>(true);
  const [unavailableItems, setUnavailableItems] = useState<OrderPreviewUnavailableItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isError, setIsError] = useState<boolean>(false);
  const [refreshTick, setRefreshTick] = useState<number>(0);

  const requestIdRef = useRef(0);
  const lastFetchAtRef = useRef(0);
  const onUnavailableRef = useRef(onUnavailableItems);
  onUnavailableRef.current = onUnavailableItems;

  const clearPreviewState = useCallback((zeroed: boolean) => {
    setCalculatedItems([]);
    setSubtotal(zeroed ? 0 : null);
    setDeliveryCharge(0);
    setMerchandiseDiscountAmount(0);
    setShippingDiscountAmount(0);
    setDiscountAmount(0);
    setTotalAmount(zeroed ? 0 : null);
    setCanCheckout(zeroed);
    setUnavailableItems([]);
  }, []);

  const requestKey = useMemo(
    () =>
      JSON.stringify({
        items: items.map((i) => ({ productId: i.productId, quantity: i.quantity, size: i.size || "" })),
        city: city || "",
        couponCode: couponCode || "",
        phone: phone || "",
      }),
    [items, city, couponCode, phone]
  );

  const refetch = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  useEffect(() => {
    if (!enabled || items.length === 0) {
      // Invalidate any in-flight request so it cannot repopulate state after clear/disable.
      requestIdRef.current += 1;
      clearPreviewState(items.length === 0);
      setIsLoading(false);
      setIsError(false);
      return;
    }

    const myRequestId = ++requestIdRef.current;
    lastFetchAtRef.current = Date.now();
    setIsLoading(true);
    setIsError(false);

    const run = async () => {
      try {
        const body: Record<string, any> = {
          items: items.map((item) => ({
            productId: item.productId,
            quantity: item.quantity,
            size: item.size,
          })),
        };
        if (city) body.city = city;
        if (couponCode) body.couponCode = couponCode;
        if (phone) body.phone = phone;

        const token = getUserToken();
        const res: any = await postData({
          url: apiConfig.customer.orderPreviewUrl || "orders/preview",
          token,
          body,
        });

        // Ignore stale responses if a newer request has already been dispatched.
        if (myRequestId !== requestIdRef.current) return;

        const data = res?.data || res;
        if (!data) {
          clearPreviewState(false);
          setIsError(true);
          return;
        }

        const unavailable: OrderPreviewUnavailableItem[] = Array.isArray(data.unavailableItems)
          ? data.unavailableItems
          : [];
        setUnavailableItems(unavailable);
        if (unavailable.length > 0 && onUnavailableRef.current) {
          onUnavailableRef.current(unavailable);
        }

        const calcList = normalizeOrderPreviewItems(data);
        setCalculatedItems(calcList);
        if (data.subtotal !== undefined) setSubtotal(Number(data.subtotal) || 0);
        if (data.deliveryCharge !== undefined) setDeliveryCharge(Number(data.deliveryCharge) || 0);
        if (data.merchandiseDiscountAmount !== undefined) {
          setMerchandiseDiscountAmount(Number(data.merchandiseDiscountAmount) || 0);
        }
        if (data.shippingDiscountAmount !== undefined) {
          setShippingDiscountAmount(Number(data.shippingDiscountAmount) || 0);
        }
        if (data.discountAmount !== undefined) setDiscountAmount(Number(data.discountAmount) || 0);
        if (data.totalAmount !== undefined) setTotalAmount(Number(data.totalAmount) || 0);
        setCanCheckout(data.canCheckout !== false);
      } catch {
        if (myRequestId !== requestIdRef.current) return;
        // Never leave stale pricing visible after a failed authoritative preview.
        clearPreviewState(false);
        setIsError(true);
      } finally {
        if (myRequestId === requestIdRef.current) {
          setIsLoading(false);
        }
      }
    };

    run();
  }, [requestKey, enabled, refreshTick]);

  // Revalidate stale preview whenever customer returns to this browser tab (throttled to avoid duplicates).
  useEffect(() => {
    if (!enabled || items.length === 0) return;

    const triggerIfStale = () => {
      if (Date.now() - lastFetchAtRef.current < 500) return;
      refetch();
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        triggerIfStale();
      }
    };
    const handleFocus = () => triggerIfStale();

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", handleFocus);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", handleFocus);
    };
  }, [enabled, items.length, refetch]);

  const serverItemPrices = useMemo(() => {
    const map: Record<string, { basePrice: number; unitPrice: number; itemSubtotal: number }> = {};
    for (const calc of calculatedItems) {
      const key = `${calc.productId}::${calc.size || ""}`;
      map[key] = {
        basePrice: Number(calc.basePrice) || 0,
        unitPrice: Number(calc.unitPrice) || 0,
        itemSubtotal: Number(calc.itemSubtotal) || 0,
      };
    }
    return map;
  }, [calculatedItems]);

  return {
    items: calculatedItems,
    calculatedItems,
    serverItemPrices,
    subtotal,
    deliveryCharge,
    merchandiseDiscountAmount,
    shippingDiscountAmount,
    discountAmount,
    totalAmount,
    canCheckout,
    unavailableItems,
    isLoading,
    isError,
    refetch,
  };
}
