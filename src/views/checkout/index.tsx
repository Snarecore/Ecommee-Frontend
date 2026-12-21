'use client';

import React, { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAtomValue } from "jotai";
import { userAtom } from "@/store/user-store";
import useCart, { getCartLineKey } from "@/hooks/useCart";
import { finalPrice, formatImageUrl } from "@/utils/product-utils";
import { isProductOutOfStock, isSizeOutOfStock } from "@/utils/stock-utils";
import { PaymentMethod } from "@/utils/order-service";
import { BD_DISTRICTS, toDistrict } from "@/constants/bd-districts";
import apiConfig from "@/config/api.json";
import { postData } from "@/services/api-service";
import { getUserToken } from "@/hooks/useApi";
import {
  FaCheckCircle,
  FaTruck,
  FaCreditCard,
  FaMoneyBillWave,
  FaMapMarkerAlt,
  FaPhoneAlt,
  FaEnvelope,
  FaUser,
  FaStickyNote,
  FaExclamationTriangle,
  FaArrowLeft,
  FaLock
} from "react-icons/fa";
import { showErrorToast, showSuccessToast } from "@/utils/toast-utils";
import CouponInput from "@/component/coupon/CouponInput";
import StripeCardSection, { StripeCardSectionRef } from "@/component/payment/StripeCardSection";
import { PhoneOtpModal } from "@/component/checkout/PhoneOtpModal";
import { CheckoutVerificationService } from "@/services/checkout-verification.service";
import { getGuestOrderHeaders } from "@/utils/guest-order-token";
import {
  getOrCreateCheckoutSessionToken,
  clearCheckoutSessionToken,
  trackCheckoutDraft,
  flushCheckoutDraft,
  cancelPendingCheckoutDraft
} from "@/services/incomplete-checkout.service";
import {
  buildCheckoutFingerprint,
  getOrStartCheckoutAttempt,
  recordAttemptOrder,
  markAwaitingGatewayPayment,
  clearCheckoutAttempt,
  CheckoutAttempt,
  CheckoutAttemptOrder
} from "@/services/checkout-attempt.service";

const CheckoutView = () => {
  const router = useRouter();
  const user = useAtomValue(userAtom);
  const { cartItems, clearCart, removeFromCart } = useCart();
  
  const stripeCardRef = React.useRef<StripeCardSectionRef>(null);

  const [orderSubmitted, setOrderSubmitted] = useState(false);
  const [isMounted, setIsMounted] = useState(false);
  const [isOtpModalOpen, setIsOtpModalOpen] = useState(false);
  const [verifiedPhoneRecord, setVerifiedPhoneRecord] = useState<{ verificationId: string; phone: string } | null>(null);

  const [appliedCoupon, setAppliedCoupon] = useState<{
    couponCode: string;
    discountAmount: number;
    discountType: string;
    discountValue: number;
  } | null>(null);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  // Redirect if cart is empty or has out-of-stock items (unless order was just submitted)
  useEffect(() => {
    if (!isMounted) return;

    const hasOutOfStock = cartItems.some(
      (item) => isProductOutOfStock(item) || (item.selectedSize ? isSizeOutOfStock(item, item.selectedSize) : false)
    );
    if ((cartItems.length === 0 || hasOutOfStock) && !orderSubmitted) {
      if (hasOutOfStock) {
        showErrorToast("Your cart contains Out of Stock items. Please remove them before checkout.");
      }
      router.push("/cart");
    }
  }, [cartItems, orderSubmitted, router, isMounted]);

  // Form State
  const [name, setName] = useState(user?.name || "");
  const [phone, setPhone] = useState((user as any)?.phone || "");
  const [email, setEmail] = useState((user as any)?.email || "");
  const [address, setAddress] = useState((user as any)?.address || "");
  // District from the fixed list: the server prices delivery by exact district.
  const [city, setCity] = useState(toDistrict((user as any)?.city) || "Dhaka");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("COD");
  const [specialNote, setSpecialNote] = useState("");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [requireOtp, setRequireOtp] = useState<boolean>(true);

  useEffect(() => {
    CheckoutVerificationService.getConfig()
      .then((cfg) => {
        if (cfg && typeof cfg.requireCheckoutOtp === 'boolean') {
          setRequireOtp(cfg.requireCheckoutOtp);
        }
      })
      .catch(() => {});
  }, []);

  // Sync user info if loaded later
  useEffect(() => {
    if (user) {
      const u = user as any;
      if (u.name && !name) setName(u.name);
      if (u.phone && !phone) setPhone(u.phone);
      if (u.email && !email) setEmail(u.email);
      if (u.address && !address) setAddress(u.address);
      if (u.city && !city) setCity(toDistrict(u.city));
    }
  }, [user]);

  // Server-authoritative Price & Delivery Calculation (Backend SSOT)
  // The order is placed only against a server-calculated total. If the preview fails we do not
  // fall back to a local estimate: the customer would see one amount and be charged another.
  const [serverCalculation, setServerCalculation] = useState<{
    subtotal: number;
    deliveryCharge: number;
    deliveryZone: "inside_dhaka" | "outside_dhaka";
    discountAmount: number;
    totalAmount: number;
    canCheckout: boolean;
    unavailableItems: Array<{ productId: string; size?: string; code: string; message: string }>;
    itemPrices?: Record<string, { unitPrice: number; itemSubtotal: number }>;
  } | null>(null);
  const [isCalculatingPrice, setIsCalculatingPrice] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [previewRetryKey, setPreviewRetryKey] = useState(0);

  useEffect(() => {
    if (!isMounted || cartItems.length === 0) return;

    let isCancelled = false;
    const fetchServerCalculation = async () => {
      setIsCalculatingPrice(true);
      setPreviewFailed(false);
      try {
        const payload = {
          items: cartItems.map((item) => ({
            productId: item.id,
            quantity: item.quantity ?? 1,
            size: item.selectedSize
          })),
          city: city.trim(),
          phone: phone.trim() || undefined,
          couponCode: appliedCoupon?.couponCode || undefined
        };
        const token = getUserToken();
        const res: any = await postData({
          url: apiConfig.customer.orderPreviewUrl || "orders/preview",
          token,
          body: payload
        });
        const data = res?.data || res;
        if (!isCancelled && data && (data.subtotal !== undefined || data.totalAmount !== undefined)) {
          const itemPrices: Record<string, { unitPrice: number; itemSubtotal: number }> = {};
          const previewItems = Array.isArray(data.items)
            ? data.items
            : Array.isArray(data.calculatedItems)
              ? data.calculatedItems
              : [];
          for (const calc of previewItems) {
            itemPrices[`${calc.productId}::${calc.size || ""}`] = {
              unitPrice: Number(calc.unitPrice) || 0,
              itemSubtotal: Number(calc.itemSubtotal) || 0
            };
          }
          setServerCalculation({
            subtotal: Number(data.subtotal) || 0,
            deliveryCharge: Number(data.deliveryCharge) || 0,
            deliveryZone: data.deliveryZone === "inside_dhaka" ? "inside_dhaka" : "outside_dhaka",
            discountAmount: Number(data.discountAmount) || 0,
            totalAmount: Number(data.totalAmount) || 0,
            canCheckout: data.canCheckout !== false,
            unavailableItems: Array.isArray(data.unavailableItems) ? data.unavailableItems : [],
            itemPrices
          });
        } else if (!isCancelled) {
          setServerCalculation(null);
          setPreviewFailed(true);
        }
      } catch (err) {
        if (!isCancelled) {
          setServerCalculation(null);
          setPreviewFailed(true);
        }
      } finally {
        if (!isCancelled) setIsCalculatingPrice(false);
      }
    };

    fetchServerCalculation();

    return () => {
      isCancelled = true;
    };
    // phone is read for the guest coupon-limit check; re-pricing on every keystroke is not needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartItems, city, appliedCoupon, isMounted, previewRetryKey]);

  // Totals shown and charged come only from the server.
  const cartSubtotal = serverCalculation?.subtotal ?? 0;
  const deliveryCharge = serverCalculation?.deliveryCharge ?? 0;
  const deliveryZone = serverCalculation?.deliveryZone ?? (city === "Dhaka" ? "inside_dhaka" : "outside_dhaka");
  const couponDiscount = serverCalculation?.discountAmount ?? 0;
  const grandTotal = serverCalculation?.totalAmount ?? 0;
  const unavailableItems = serverCalculation?.unavailableItems ?? [];
  const pricingReady = Boolean(serverCalculation) && !isCalculatingPrice && !previewFailed;
  const canPlaceOrder = pricingReady && serverCalculation!.canCheckout && Boolean(city);
  const formatAmount = (n: number) => (pricingReady ? `৳${n.toFixed(2)}` : "…");

  const removeUnavailableItems = () => {
    const blocked = new Set(unavailableItems.map((u) => `${u.productId}::${u.size || ""}`));
    const blockedProducts = new Set(unavailableItems.filter((u) => u.code === "PRODUCT_UNAVAILABLE").map((u) => u.productId));
    cartItems
      .filter((it) => blockedProducts.has(it.id) || blocked.has(`${it.id}::${it.selectedSize || ""}`))
      .forEach((it) => removeFromCart(it));
    showSuccessToast("Unavailable items removed from your cart.");
  };

  // Debounced Incomplete Checkout Tracking (starts once a valid mobile number is entered)
  const checkoutDraft = React.useMemo(
    () => ({
      name,
      phone,
      email,
      address,
      city,
      items: cartItems.map((it) => ({
        productId: it.id,
        size: it.selectedSize || undefined,
        quantity: it.quantity ?? 1
      }))
    }),
    [name, phone, email, address, city, cartItems]
  );

  useEffect(() => {
    if (!isMounted || cartItems.length === 0 || orderSubmitted) return;
    trackCheckoutDraft(checkoutDraft);
  }, [checkoutDraft, cartItems.length, isMounted, orderSubmitted]);

  // Send a pending draft right away if the customer leaves before the debounce fires.
  useEffect(() => {
    if (!isMounted || orderSubmitted) return;
    const onHide = () => {
      if (document.visibilityState === "hidden") flushCheckoutDraft(checkoutDraft);
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [checkoutDraft, isMounted, orderSubmitted]);

  // Synchronous guard: React state updates are async, so a fast double click could otherwise
  // start two submissions before `isSubmitting` re-renders the button as disabled.
  const submitLockRef = React.useRef(false);

  const notifyAdminTabs = () => {
    if (typeof window === "undefined" || !("BroadcastChannel" in window)) return;
    try {
      const bc = new BroadcastChannel("fashion_time_admin_notifications");
      bc.postMessage({ type: "NEW_ADMIN_NOTIF_AVAILABLE" });
      bc.close();
    } catch {}
  };

  /** Order is placed and needs no further payment step in this tab: empty the cart and end the attempt. */
  const completeCheckout = () => {
    setOrderSubmitted(true);
    cancelPendingCheckoutDraft();
    clearCart();
    clearCheckoutSessionToken();
    clearCheckoutAttempt();
    notifyAdminTabs();
  };

  const storeGuestOrderTokens = (created: any, orderIds: string[]) => {
    if (typeof window === "undefined") return;
    try {
      for (const ref of orderIds) {
        if (created?.guestAccessToken) sessionStorage.setItem(`guest_order_token_${ref}`, created.guestAccessToken);
        if (created?.accountClaimToken) sessionStorage.setItem(`guest_claim_token_${ref}`, created.accountClaimToken);
      }
    } catch {}
  };

  /**
   * Creates the order at most once per checkout attempt. Retries after a failed card or gateway
   * step reuse the stored order; a lost response is answered by the server's idempotency replay.
   */
  const ensureOrderForAttempt = async (
    attempt: CheckoutAttempt,
    verificationId?: string
  ): Promise<{ attempt: CheckoutAttempt; order: CheckoutAttemptOrder }> => {
    if (attempt.order) return { attempt, order: attempt.order };

    const response: any = await postData({
      url: apiConfig.customer.createOrderUrl || "orders",
      token: getUserToken(),
      body: {
        idempotencyKey: attempt.idempotencyKey,
        paymentMethod,
        // Order-first flow marker; the server never trusts client prices or gateway ids.
        paymentIntentId: paymentMethod === "COD" ? "COD" : paymentMethod === "SSLCOMMERZ" ? "SSLCOMMERZ" : "PENDING_STRIPE",
        items: cartItems.map((item) => ({
          productId: item.id,
          quantity: item.quantity ?? 1,
          size: item.selectedSize || undefined
        })),
        name: name.trim(),
        phone: phone.trim(),
        email: email.trim() || undefined,
        address: address.trim(),
        shippingAddress: {
          name: name.trim(),
          phone: phone.trim(),
          email: email.trim() || undefined,
          address: address.trim(),
          city: city.trim() || "Dhaka"
        },
        specialNote: specialNote.trim() || undefined,
        couponCode: appliedCoupon?.couponCode || undefined,
        verificationId: verificationId || undefined,
        checkoutSessionToken: getOrCreateCheckoutSessionToken()
      }
    });

    if (!response || response.error) {
      throw new Error(response?.message || "Order creation failed on server. Please try again.");
    }

    const created = response?.data || response;
    if (!created?.id) {
      throw new Error("Order was not accepted by server. Please try again.");
    }

    const order: CheckoutAttemptOrder = { id: created.id, orderId: created.orderId };
    storeGuestOrderTokens(created, [order.id, order.orderId].filter(Boolean) as string[]);
    return { attempt: recordAttemptOrder(attempt, order), order };
  };

  const payWithStripe = async (order: CheckoutAttemptOrder) => {
    // Re-initialising an order with a live Stripe attempt returns that same PaymentIntent.
    const stripeInitRes: any = await postData({
      url: "payments/stripe/init",
      token: getUserToken(),
      headers: getGuestOrderHeaders(order.id),
      body: { orderId: order.id }
    });
    const initData = stripeInitRes?.data || stripeInitRes;
    const clientSecret = stripeInitRes?.error ? undefined : initData?.clientSecret;
    if (!clientSecret) {
      throw new Error(stripeInitRes?.message || "Failed to initialize card payment. Please try again.");
    }
    if (!stripeCardRef.current) {
      throw new Error("Card details missing. Please enter your card information.");
    }

    const stripeResult = await stripeCardRef.current.confirmPayment(clientSecret, {
      name: name.trim() || "Customer",
      email: email.trim() || user?.email || undefined,
      phone: phone.trim() || undefined,
      address: { line1: address.trim() || undefined, city: city.trim() || undefined }
    });

    if (stripeResult.error) {
      // Keep the cart and the order: the customer can fix the card and retry the same order.
      throw new Error(stripeResult.error.message || "Card payment confirmation failed.");
    }
    const status = stripeResult.paymentIntent?.status;
    if (status !== "succeeded" && status !== "processing") {
      throw new Error("Card payment could not be completed. Please try again.");
    }

    completeCheckout();
    showSuccessToast("Payment successful! Your order has been placed.");
    router.push(`/order-confirmation/${order.id}`);
  };

  const payWithSslCommerz = async (attempt: CheckoutAttempt, order: CheckoutAttemptOrder) => {
    // First visit to the gateway starts a session; coming back after a failed or cancelled
    // payment uses the retry endpoint, which also revives an expired order when stock allows.
    const initRes: any = attempt.awaitingGatewayPayment
      ? await postData({
          url: `payments/order/${order.id}/retry`,
          token: getUserToken(),
          headers: getGuestOrderHeaders(order.id),
          body: {}
        })
      : await postData({
          url: "payments/sslcommerz/init",
          token: getUserToken(),
          headers: getGuestOrderHeaders(order.id),
          body: {
            orderId: order.id,
            customerName: name.trim(),
            customerPhone: phone.trim(),
            customerAddress: address.trim(),
            customerCity: city.trim(),
            frontendCallbackUrl: window.location.origin
          }
        });

    const gatewayUrl = initRes?.error ? undefined : initRes?.gatewayPageUrl || initRes?.data?.gatewayPageUrl;
    if (!gatewayUrl) {
      throw new Error(initRes?.failedReason || initRes?.message || "Failed to start the SSLCommerz payment. Please try again.");
    }

    // The cart is kept until the order-confirmation page sees the payment confirmed by the
    // server, so a cancelled or failed payment leaves the customer's cart intact.
    markAwaitingGatewayPayment(attempt);
    setOrderSubmitted(true);
    cancelPendingCheckoutDraft();
    window.location.href = gatewayUrl;
  };

  const executeOrderSubmission = async (verificationId?: string) => {
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    setIsSubmitting(true);
    setPaymentError(null);

    try {
      if (paymentMethod === "Online" && (!stripeCardRef.current || !stripeCardRef.current.isReady())) {
        showErrorToast("Card payment is still loading. Please try again in a moment.");
        return;
      }

      const fingerprint = buildCheckoutFingerprint({
        items: cartItems.map((item) => ({
          productId: item.id,
          size: item.selectedSize || undefined,
          quantity: item.quantity ?? 1
        })),
        name,
        phone,
        email,
        address,
        city,
        couponCode: appliedCoupon?.couponCode,
        paymentMethod
      });

      const { attempt, order } = await ensureOrderForAttempt(getOrStartCheckoutAttempt(fingerprint), verificationId);

      if (paymentMethod === "Online") {
        await payWithStripe(order);
        return;
      }
      if (paymentMethod === "SSLCOMMERZ") {
        await payWithSslCommerz(attempt, order);
        return;
      }

      completeCheckout();
      showSuccessToast("Order submitted successfully! Your order is now waiting for admin approval.");
      router.push(`/order-confirmation/${order.id}`);
    } catch (err: any) {
      const message = err?.message || "Payment process failed. Please try again.";
      setPaymentError(message);
      showErrorToast(message);
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  // Handle Form Submission
  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setPaymentError(null);

    if (!name.trim()) {
      showErrorToast("Please enter your full name.");
      return;
    }
    if (!phone.trim()) {
      showErrorToast("Please enter your phone number.");
      return;
    }
    if (email.trim() && !/\S+@\S+\.\S+/.test(email.trim())) {
      showErrorToast("Please enter a valid email address or leave it blank.");
      return;
    }
    if (!address.trim()) {
      showErrorToast("Please enter your delivery address.");
      return;
    }
    if (!city) {
      showErrorToast("Please select your district.");
      return;
    }
    if (!canPlaceOrder) {
      showErrorToast(
        unavailableItems.length > 0
          ? "Some items in your cart can't be ordered. Remove them to continue."
          : "Your total is still being calculated. Please wait a moment and try again."
      );
      return;
    }

    if (requireOtp && !verifiedPhoneRecord) {
      setIsOtpModalOpen(true);
      return;
    }

    await executeOrderSubmission(verifiedPhoneRecord?.verificationId);
  };

  if (!isMounted) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FBF9F5] dark:bg-slate-900">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-[var(--color-green-primary)]"></div>
      </div>
    );
  }

  if (cartItems.length === 0 && !orderSubmitted) return null;

  return (
    <div className="min-h-screen bg-gray-50 py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto">
        {/* Header Breadcrumb */}
        <div className="mb-6 flex items-center justify-between">
          <div>
            <Link
              href="/cart"
              className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--color-green-primary)] hover:underline"
            >
              <FaArrowLeft /> Back to Shopping Cart
            </Link>
            <h1 className="text-3xl font-extrabold text-[var(--color-green-primary)] mt-2">
              Checkout & Shipping
            </h1>
          </div>
          <div className="hidden sm:flex items-center gap-2 text-sm font-medium text-gray-500">
            <span>Cart</span>
            <span>&rarr;</span>
            <span className="text-[var(--color-green-primary)] font-bold">Checkout</span>
            <span>&rarr;</span>
            <span>Confirmation</span>
          </div>
        </div>

        {/* Payment Error Alert Box (In-Place Recovery) */}
        {paymentError && (
          <div className="mb-6 p-4 rounded-xl bg-red-50 border border-red-200 text-red-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-sm">
            <div className="flex items-center gap-3">
              <FaExclamationTriangle className="text-red-600 text-2xl shrink-0" />
              <div>
                <h4 className="font-bold">Payment Transaction Failed</h4>
                <p className="text-sm text-red-700">{paymentError}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setPaymentError(null)}
                className="px-4 py-2 bg-red-600 text-white text-xs font-bold rounded-lg hover:bg-red-700 transition"
              >
                Retry Payment
              </button>
              <button
                type="button"
                onClick={() => {
                  setPaymentMethod("COD");
                  setPaymentError(null);
                }}
                className="px-4 py-2 bg-white border border-red-300 text-red-800 text-xs font-bold rounded-lg hover:bg-red-100 transition"
              >
                Switch to Cash on Delivery
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handlePlaceOrder} className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Left Side: Step-by-Step Checkout Sections */}
          <div className="lg:col-span-8 space-y-4">
            {/* Section 1: Shipping & Delivery Information */}
            <div className="bg-white rounded-xl p-4 sm:p-5 border border-gray-100 shadow-sm">
              <div className="flex items-center gap-2.5 pb-3 border-b border-gray-100 mb-4">
                <span className="w-7 h-7 rounded-full bg-[var(--color-green-primary)] text-white font-bold flex items-center justify-center text-xs">
                  1
                </span>
                <h2 className="text-lg font-bold text-[var(--color-green-primary)] flex items-center gap-2">
                  <FaMapMarkerAlt /> Delivery Information
                </h2>
              </div>

              <div className="space-y-3">
                {/* Line 1: 3 Input Fields (Full Name, Phone Number, Email Address) */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1 flex items-center gap-1">
                      <FaUser className="text-gray-400" /> Full Name <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Enter your full name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full border border-gray-200 rounded-lg p-2.5 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-green-primary)] transition"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1 flex items-center gap-1">
                      <FaPhoneAlt className="text-gray-400" /> Phone Number <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="tel"
                      required
                      placeholder="e.g. 01810000000"
                      value={phone}
                      onChange={(e) => {
                        setPhone(e.target.value);
                        setVerifiedPhoneRecord(null);
                      }}
                      className="w-full border border-gray-200 rounded-lg p-2.5 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-green-primary)] transition"
                    />
                    {verifiedPhoneRecord ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded mt-1 border border-emerald-200">
                        <FaCheckCircle className="text-[10px]" /> Verified Number
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          if (!phone.trim()) {
                            showErrorToast("Please enter your phone number first.");
                            return;
                          }
                          setIsOtpModalOpen(true);
                        }}
                        className="text-[11px] text-emerald-700 hover:text-emerald-800 font-semibold underline mt-1 block cursor-pointer"
                      >
                        Verify with OTP
                      </button>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1 flex items-center gap-1">
                      <FaEnvelope className="text-gray-400" /> Email Address <span className="text-gray-400 text-[10px] font-normal">(Optional)</span>
                    </label>
                    <input
                      type="email"
                      placeholder="e.g. yourname@example.com (optional)"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full border border-gray-200 rounded-lg p-2.5 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-green-primary)] transition"
                    />
                  </div>
                </div>

                {/* Line 2: 2 Input Fields (Full Delivery Address, City / District) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      Full Delivery Address <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="House / Flat No, Road Name, Area details"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      className="w-full border border-gray-200 rounded-lg p-2.5 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-green-primary)] transition"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      City / District <span className="text-red-500">*</span>
                    </label>
                    <select
                      required
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full border border-gray-200 rounded-lg p-2.5 text-xs sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[var(--color-green-primary)] transition"
                    >
                      <option value="" disabled>
                        Select your district
                      </option>
                      {BD_DISTRICTS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <p className="text-[11px] text-gray-500 leading-snug flex items-start gap-1.5">
                  <FaLock className="text-gray-400 mt-0.5 shrink-0" />
                  Once you enter a valid mobile number, we save these details so our team can help you finish
                  your order if checkout is interrupted. See our{" "}
                  <Link href="/privacy-policy" className="underline hover:text-gray-700">privacy policy</Link>.
                </p>
              </div>
            </div>

            {/* Section 2: Delivery Area & Method */}
            <div className="bg-white rounded-xl p-4 sm:p-5 border border-gray-100 shadow-sm">
              <div className="flex items-center gap-2.5 pb-2.5 border-b border-gray-100 mb-3.5">
                <span className="w-7 h-7 rounded-full bg-[var(--color-green-primary)] text-white font-bold flex items-center justify-center text-xs">
                  2
                </span>
                <h2 className="text-base sm:text-lg font-bold text-[var(--color-green-primary)] flex items-center gap-2">
                  <FaTruck /> Delivery Zone & Charge
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div
                  className={`p-3.5 rounded-lg border-2 transition-all ${
                    deliveryZone === "inside_dhaka"
                      ? "border-[var(--color-green-primary)] bg-teal-50/40 shadow-xs ring-1 ring-[var(--color-green-primary)]/20"
                      : "border-gray-200 opacity-60"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-gray-800 text-sm">Inside Dhaka</span>
                    <span className="text-base font-extrabold text-[var(--color-green-primary)]">৳60</span>
                  </div>
                  <p className="text-[11px] text-gray-500 mt-0.5">Delivery within 24-48 hours</p>
                  {deliveryZone === "inside_dhaka" && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 mt-1.5 bg-emerald-100 px-2 py-0.5 rounded-full">
                      <FaCheckCircle className="text-[10px]" /> Auto-synced for Dhaka
                    </span>
                  )}
                </div>

                <div
                  className={`p-3.5 rounded-lg border-2 transition-all ${
                    deliveryZone === "outside_dhaka"
                      ? "border-[var(--color-green-primary)] bg-teal-50/40 shadow-xs ring-1 ring-[var(--color-green-primary)]/20"
                      : "border-gray-200 opacity-60"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-gray-800 text-sm">Outside Dhaka</span>
                    <span className="text-base font-extrabold text-[var(--color-green-primary)]">৳120</span>
                  </div>
                  <p className="text-[11px] text-gray-500 mt-0.5">Delivery within 2-4 business days</p>
                  {deliveryZone === "outside_dhaka" && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 mt-1.5 bg-emerald-100 px-2 py-0.5 rounded-full">
                      <FaCheckCircle className="text-[10px]" /> Auto-synced for District
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Section 3: Payment Method Selection */}
            <div className="bg-white rounded-xl p-4 sm:p-5 border border-gray-100 shadow-sm space-y-3.5">
              <div className="flex items-center gap-2.5 pb-2.5 border-b border-gray-100">
                <span className="w-7 h-7 rounded-full bg-[var(--color-green-primary)] text-white font-bold flex items-center justify-center text-xs">
                  3
                </span>
                <h2 className="text-base sm:text-lg font-bold text-[var(--color-green-primary)] flex items-center gap-2">
                  <FaCreditCard /> Payment Method
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label
                  onClick={() => setPaymentMethod("SSLCOMMERZ")}
                  className={`cursor-pointer p-3 rounded-lg border-2 flex items-start gap-2.5 transition-all ${
                    paymentMethod === "SSLCOMMERZ"
                      ? "border-[var(--color-green-primary)] bg-teal-50/40 shadow-xs ring-1 ring-[var(--color-green-primary)]/20"
                      : "border-gray-200 hover:border-gray-300"
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentMethod"
                    checked={paymentMethod === "SSLCOMMERZ"}
                    onChange={() => setPaymentMethod("SSLCOMMERZ")}
                    className="mt-0.5 accent-[var(--color-green-primary)] w-4 h-4 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-gray-800 text-xs sm:text-sm flex items-center gap-1.5 flex-wrap">
                      <FaCreditCard className="text-pink-600 shrink-0" />
                      <span className="truncate">bKash / Nagad / Cards</span>
                    </div>
                    <div className="flex items-center gap-1 mt-1.5 flex-wrap">
                      <span className="text-[9px] bg-pink-100 text-pink-700 font-bold px-1.5 py-0.5 rounded">bKash</span>
                      <span className="text-[9px] bg-orange-100 text-orange-700 font-bold px-1.5 py-0.5 rounded">Nagad</span>
                      <span className="text-[9px] bg-purple-100 text-purple-700 font-bold px-1.5 py-0.5 rounded">Rocket</span>
                    </div>
                    <p className="text-[11px] text-gray-500 mt-1 leading-snug">
                      Instant &amp; secure checkout via SSLCommerz gateway.
                    </p>
                  </div>
                </label>

                <label
                  onClick={() => setPaymentMethod("COD")}
                  className={`cursor-pointer p-3 rounded-lg border-2 flex items-start gap-2.5 transition-all ${
                    paymentMethod === "COD"
                      ? "border-[var(--color-green-primary)] bg-teal-50/40 shadow-xs ring-1 ring-[var(--color-green-primary)]/20"
                      : "border-gray-200 hover:border-gray-300"
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentMethod"
                    checked={paymentMethod === "COD"}
                    onChange={() => setPaymentMethod("COD")}
                    className="mt-0.5 accent-[var(--color-green-primary)] w-4 h-4 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-gray-800 text-xs sm:text-sm flex items-center gap-1.5">
                      <FaMoneyBillWave className="text-emerald-600 shrink-0" /> Cash on Delivery (COD)
                    </div>
                    <p className="text-[11px] text-gray-500 mt-1.5 leading-snug">
                      Pay with cash when package is delivered to your doorstep.
                    </p>
                  </div>
                </label>

                <label
                  onClick={() => setPaymentMethod("Online")}
                  className={`cursor-pointer p-3 rounded-lg border-2 flex items-start gap-2.5 transition-all ${
                    paymentMethod === "Online"
                      ? "border-[var(--color-green-primary)] bg-teal-50/40 shadow-xs ring-1 ring-[var(--color-green-primary)]/20"
                      : "border-gray-200 hover:border-gray-300"
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentMethod"
                    checked={paymentMethod === "Online"}
                    onChange={() => setPaymentMethod("Online")}
                    className="mt-0.5 accent-[var(--color-green-primary)] w-4 h-4 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-gray-800 text-xs sm:text-sm flex items-center gap-1.5">
                      <FaCreditCard className="text-blue-600 shrink-0" /> Stripe Card
                    </div>
                    <p className="text-[11px] text-gray-500 mt-1.5 leading-snug">
                      International Credit or Debit Card payment via Stripe.
                    </p>
                  </div>
                </label>
              </div>

              {/* Stripe Card Elements Section (Lazy-loaded only when Online is selected) */}
              {paymentMethod === "Online" && (
                <StripeCardSection ref={stripeCardRef} />
              )}
            </div>

            {/* Section 4: Special Instructions (Optional) */}
            <div className="bg-white rounded-xl p-4 sm:p-5 border border-gray-100 shadow-sm">
              <div className="flex items-center gap-2.5 pb-2.5 border-b border-gray-100 mb-3">
                <span className="w-7 h-7 rounded-full bg-[var(--color-green-primary)] text-white font-bold flex items-center justify-center text-xs">
                  4
                </span>
                <h2 className="text-base sm:text-lg font-bold text-[var(--color-green-primary)] flex items-center gap-2">
                  <FaStickyNote /> Special Delivery Notes (Optional)
                </h2>
              </div>
              <textarea
                rows={2}
                placeholder="Any special instructions for the delivery rider? (e.g. Call before arrival, leave at gate)"
                value={specialNote}
                onChange={(e) => setSpecialNote(e.target.value)}
                className="w-full border border-gray-200 rounded-lg p-2.5 text-xs sm:text-sm h-20 resize-none focus:outline-none focus:ring-2 focus:ring-[var(--color-green-primary)] transition"
              ></textarea>
            </div>
          </div>

          {/* Right Side: Section 5 - Order Summary & Sticky Button */}
          <div className="lg:col-span-4">
            <div className="bg-white rounded-xl p-5 border border-gray-100 shadow-md lg:sticky lg:top-24 space-y-5">
              <h3 className="text-xl font-bold text-[var(--color-green-primary)] border-b pb-4">
                Order Summary ({cartItems.length} {cartItems.length === 1 ? "Item" : "Items"})
              </h3>

              {/* Items Preview */}
              <div className="space-y-3 max-h-60 overflow-y-auto pr-1">
                {cartItems.map((item) => {
                  const liveItemPrice = serverCalculation?.itemPrices?.[`${item.id}::${item.selectedSize || ""}`];
                  const unit = liveItemPrice
                    ? liveItemPrice.unitPrice
                    : finalPrice({
                        price: Number(item.price) || 0,
                        sellingPrice: item.sellingPrice,
                        pricing: item.pricing,
                        discountType: item.discountType,
                        discountAmount: item.discountAmount ?? 0
                      });
                  const lineTotal = liveItemPrice ? liveItemPrice.itemSubtotal : unit * (item.quantity ?? 1);
                  return (
                    <div key={getCartLineKey(item)} className="flex items-center gap-3 text-sm">
                      <Image
                        src={formatImageUrl(item.featuredImage)}
                        alt={item.name}
                        width={48}
                        height={48}
                        className="w-12 h-12 object-cover rounded-lg shrink-0 border"
                      />
                      <div className="flex-1 truncate">
                        <p className="font-semibold text-gray-800 truncate">{item.name}</p>
                        <p className="text-xs text-gray-500">
                          {item.selectedSize ? `Size: ${item.selectedSize} · ` : ""}Qty: {item.quantity}
                        </p>
                      </div>
                      <div className="font-bold text-gray-800">
                        ৳{lineTotal.toFixed(2)}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Coupon Section */}
              <div className="border-t pt-4">
                <CouponInput
                  items={cartItems.map((i) => ({ productId: i.id, quantity: i.quantity ?? 1 }))}
                  deliveryZone={deliveryZone}
                  phone={phone}
                  appliedCouponCode={appliedCoupon?.couponCode}
                  appliedDiscountAmount={appliedCoupon?.discountAmount}
                  onCouponApplied={(res) => {
                    setAppliedCoupon({
                      couponCode: res.couponCode,
                      discountAmount: res.discountAmount,
                      discountType: res.discountType,
                      discountValue: res.discountValue
                    });
                    showSuccessToast(`Coupon "${res.couponCode}" applied! (-৳${res.discountAmount.toFixed(2)})`);
                  }}
                  onCouponRemoved={() => {
                    setAppliedCoupon(null);
                    showSuccessToast("Coupon removed.");
                  }}
                />
              </div>

              {/* Cost Calculations */}
              <div className="border-t border-b border-gray-100 py-4 space-y-2 text-sm text-gray-600">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span className="font-semibold text-gray-800">{formatAmount(cartSubtotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span>
                    Delivery Charge ({deliveryZone === "inside_dhaka" ? "Inside Dhaka" : "Outside Dhaka"})
                  </span>
                  <span className="font-semibold text-gray-800">{formatAmount(deliveryCharge)}</span>
                </div>
                {appliedCoupon && (
                  <div className="flex justify-between text-emerald-600 font-semibold">
                    <span>Coupon Discount ({appliedCoupon.couponCode})</span>
                    <span>-{formatAmount(couponDiscount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-base font-extrabold text-[var(--color-green-primary)] pt-2 border-t border-gray-100">
                  <span>Total Amount</span>
                  <span>{formatAmount(grandTotal)}</span>
                </div>
              </div>

              {previewFailed && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 flex items-start gap-2">
                  <FaExclamationTriangle className="mt-0.5 shrink-0" />
                  <div>
                    We couldn&apos;t calculate your total right now, so the order can&apos;t be placed yet.{" "}
                    <button type="button" onClick={() => setPreviewRetryKey((k) => k + 1)} className="font-semibold underline cursor-pointer">
                      Try again
                    </button>
                  </div>
                </div>
              )}

              {unavailableItems.length > 0 && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 space-y-1.5">
                  <p className="font-semibold flex items-center gap-1.5">
                    <FaExclamationTriangle /> Some items can&apos;t be ordered
                  </p>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {unavailableItems.map((u) => (
                      <li key={`${u.productId}-${u.size || ""}`}>{u.message}</li>
                    ))}
                  </ul>
                  <button type="button" onClick={removeUnavailableItems} className="font-semibold underline cursor-pointer">
                    Remove unavailable items
                  </button>
                </div>
              )}

              {/* Place Order Button */}
              <button
                type="submit"
                disabled={isSubmitting || !canPlaceOrder}
                className="w-full py-2.5 bg-[var(--color-green-primary)] hover:opacity-95 text-white font-bold text-base rounded-full shadow-md transition-all duration-300 disabled:opacity-50 cursor-pointer flex items-center justify-center"
              >
                {isSubmitting ? (
                  "Processing Order..."
                ) : paymentMethod === "Online" ? (
                  `Pay Now (${formatAmount(grandTotal)})`
                ) : (
                  `Place Order (${formatAmount(grandTotal)})`
                )}
              </button>
            </div>
          </div>
        </form>
      </div>

      <PhoneOtpModal
        isOpen={isOtpModalOpen}
        onClose={() => setIsOtpModalOpen(false)}
        rawPhone={phone}
        onVerified={(vId, vPhone) => {
          setVerifiedPhoneRecord({ verificationId: vId, phone: vPhone });
          executeOrderSubmission(vId);
        }}
      />
    </div>
  );
};

export default CheckoutView;
