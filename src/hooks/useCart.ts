import { useAtom } from "jotai";
import { Product } from "../interface/product.interface";
import { cartAtom, cartCounterAtom, CartItem } from "../store/cart-store";
import { showSuccessToast, showErrorToast } from "../utils/toast-utils";
import { isProductOutOfStock, isSizeOutOfStock } from "../utils/stock-utils";
import { finalPrice } from "../utils/product-utils";

/**
 * A cart line is one product in one size. Everything that changes a line (quantity, removal,
 * React keys) goes through this key, so two sizes of the same product never affect each other.
 */
export const getCartLineKey = (item: { id: string; selectedSize?: string | null; selectedColor?: string | null }): string =>
	`${item.id}::${item.selectedSize || ""}::${item.selectedColor || ""}`;

/**
 * Units of this product/size that can be bought, or null when the store does not track stock for it.
 * Read from the product before it is spread into a cart line, because the line's own `quantity`
 * is the cart quantity and overwrites the product's stock field.
 */
const getStockLimit = (product: Product, size?: string): number | null => {
	const p = product as Product & { availableStock?: number };
	if (typeof p.availableStock === "number") return Math.max(0, p.availableStock);
	if (size && p.sizeStock && typeof p.sizeStock === "object" && size in p.sizeStock) {
		return Math.max(0, Number(p.sizeStock[size]) || 0);
	}
	if (typeof p.quantity === "number") return Math.max(0, p.quantity);
	return null;
};

/** Stock limit for a line already in the cart (its `quantity` is the cart quantity). */
const getLineStockLimit = (line: CartItem): number | null => {
	if (typeof line.availableStock === "number") return Math.max(0, line.availableStock);
	if (line.selectedSize && line.sizeStock && line.selectedSize in line.sizeStock) {
		return Math.max(0, Number(line.sizeStock[line.selectedSize]) || 0);
	}
	return null;
};

const useCart = () => {
	const [cartItems, setCartItems] = useAtom(cartAtom);
	const [cartItemCount] = useAtom(cartCounterAtom || 0);

	const addToCart = (product: Product, quantity: number = 1, selectedSize?: string | null) => {
		if (isProductOutOfStock(product)) {
			showErrorToast("This product is currently Out of Stock!");
			return;
		}
		if (selectedSize && isSizeOutOfStock(product, selectedSize)) {
			showErrorToast(`Size ${selectedSize} is currently Out of Stock!`);
			return;
		}

		const sizeToSave = selectedSize || (product as CartItem).selectedSize || undefined;
		const stockLimit = getStockLimit(product, sizeToSave);
		const lineKey = getCartLineKey({ id: product.id, selectedSize: sizeToSave });
		const existingIndex = cartItems.findIndex((item) => getCartLineKey(item) === lineKey);
		const currentQty = existingIndex > -1 ? cartItems[existingIndex].quantity : 0;
		const requestedQty = currentQty + Math.max(1, Math.floor(quantity));

		if (stockLimit !== null && requestedQty > stockLimit) {
			showErrorToast(
				stockLimit > currentQty
					? `Only ${stockLimit} available${sizeToSave ? ` in size ${sizeToSave}` : ""}.`
					: `You already have all ${stockLimit} available${sizeToSave ? ` in size ${sizeToSave}` : ""} in your cart.`
			);
			if (stockLimit <= currentQty) return;
		}
		const finalQty = stockLimit !== null ? Math.min(requestedQty, stockLimit) : requestedQty;

		if (existingIndex > -1) {
			const updatedItems = [...cartItems];
			updatedItems[existingIndex] = {
				...updatedItems[existingIndex],
				quantity: finalQty,
				...(stockLimit !== null ? { availableStock: stockLimit } : {})
			};
			setCartItems(updatedItems);
			showSuccessToast("Item quantity increased in cart.");
		} else {
			const newLine: CartItem = {
				...product,
				quantity: finalQty,
				...(sizeToSave ? { selectedSize: sizeToSave } : {}),
				...(stockLimit !== null ? { availableStock: stockLimit } : {})
			};
			setCartItems([...cartItems, newLine]);
			showSuccessToast("Item added to cart.");
		}
	};

	const removeFromCart = (line: CartItem) => {
		const lineKey = getCartLineKey(line);
		setCartItems(cartItems.filter((item) => getCartLineKey(item) !== lineKey));
		showErrorToast("Item removed from cart.");
	};

	const increaseQuantity = (line: CartItem) => {
		const lineKey = getCartLineKey(line);
		const current = cartItems.find((item) => getCartLineKey(item) === lineKey);
		if (!current) return;

		const limit = getLineStockLimit(current);
		if (limit !== null && current.quantity + 1 > limit) {
			showErrorToast(`Only ${limit} available${current.selectedSize ? ` in size ${current.selectedSize}` : ""}.`);
			return;
		}
		setCartItems(
			cartItems.map((item) => (getCartLineKey(item) === lineKey ? { ...item, quantity: item.quantity + 1 } : item))
		);
		showSuccessToast("Quantity increased.");
	};

	const decreaseQuantity = (line: CartItem) => {
		const lineKey = getCartLineKey(line);
		const current = cartItems.find((item) => getCartLineKey(item) === lineKey);
		if (!current) return;

		if (current.quantity <= 1) {
			removeFromCart(current);
			return;
		}
		setCartItems(
			cartItems.map((item) => (getCartLineKey(item) === lineKey ? { ...item, quantity: item.quantity - 1 } : item))
		);
		showSuccessToast("Quantity decreased.");
	};

	const isInCart = (product: Product) => {
		return cartItems.some((item) => item.id === product.id);
	};

	/** Display-only estimate using discounted unit prices; the server computes the payable total. */
	const calculateTotalPrice = (): number => {
		return cartItems.reduce((total, item) => {
			const unit = finalPrice({
				price: Number(item.price) || 0,
				sellingPrice: item.sellingPrice,
				pricing: item.pricing,
				discountType: item.discountType,
				discountAmount: item.discountAmount ?? 0
			});
			return total + unit * item.quantity;
		}, 0);
	};

	const clearCart = () => {
		setCartItems([]);
	};

	const restoreCart = (
		incomingItems: CartItem[],
		mode: 'merge' | 'replace' = 'merge'
	): { addedCount: number; droppedCount: number; adjustedCount: number } => {
		// 1. Sanitize and aggregate incoming items by stable variant identity
		const aggregatedIncoming = new Map<string, CartItem>();
		let droppedCount = 0;
		let adjustedCount = 0;

		for (const item of incomingItems) {
			const liveStock = Number.isInteger(item.availableStock) && (item.availableStock ?? 0) > 0 ? item.availableStock! : 0;
			if (liveStock <= 0) {
				droppedCount++;
				continue; // Skip out-of-stock incoming items
			}

			const variantKey = getCartLineKey(item);
			const safeQty = Number.isInteger(item.quantity) && item.quantity >= 1 ? item.quantity : 1;

			if (aggregatedIncoming.has(variantKey)) {
				const existing = aggregatedIncoming.get(variantKey)!;
				const newCombined = existing.quantity + safeQty;
				if (newCombined > liveStock) {
					adjustedCount++;
					existing.quantity = liveStock;
				} else {
					existing.quantity = newCombined;
				}
			} else {
				const finalQty = Math.min(safeQty, liveStock);
				if (finalQty < safeQty) adjustedCount++;
				aggregatedIncoming.set(variantKey, {
					...item,
					quantity: finalQty,
					availableStock: liveStock
				});
			}
		}

		const validatedIncomingList = Array.from(aggregatedIncoming.values());

		if (mode === 'replace') {
			setCartItems(validatedIncomingList);
			return { addedCount: validatedIncomingList.length, droppedCount, adjustedCount };
		}

		// 2. Smart Merge into current cart:
		const merged = [...cartItems];

		for (const incoming of validatedIncomingList) {
			const incomingKey = getCartLineKey(incoming);
			const existingIndex = merged.findIndex(
				(item) => getCartLineKey(item) === incomingKey
			);

			const maxStock = incoming.availableStock!;

			if (existingIndex > -1) {
				const currentItem = merged[existingIndex];
				const currentQty = Number.isInteger(currentItem.quantity) && currentItem.quantity >= 1 ? currentItem.quantity : 1;
				// Real Stock Cap
				const combinedQty = currentQty + incoming.quantity;
				const finalQty = Math.min(combinedQty, maxStock);
				if (finalQty < combinedQty) adjustedCount++;

				merged[existingIndex] = {
					...currentItem,
					price: incoming.price, // Re-sync live catalog price
					quantity: Math.max(1, finalQty),
					availableStock: maxStock
				};
			} else {
				merged.push(incoming);
			}
		}

		// 3. Final normalization of existing cart items: remove any items with stock <= 0
		const finalCartList = merged.filter((item) => {
			if (item.availableStock !== undefined && item.availableStock <= 0) {
				droppedCount++;
				return false;
			}
			return true;
		});

		setCartItems(finalCartList);
		return { addedCount: validatedIncomingList.length, droppedCount, adjustedCount };
	};

	return {
		cartItems,
		cartItemCount,
		isInCart,
		addToCart,
		removeFromCart,
		increaseQuantity,
		decreaseQuantity,
		calculateTotalPrice,
		clearCart,
		restoreCart
	};
};

export { useCart };
export default useCart;
