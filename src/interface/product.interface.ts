export enum DiscountType {
    NONE = 'NONE',
    PERCENT = 'PERCENT',
    FLAT = 'FLAT'
}

export interface ProductPricingBreakdown {
    currency: string;
    originalPrice: number;
    productDiscountAmount: number;
    priceAfterProductDiscount: number;
    megaDiscountAmount: number;
    sellingPrice: number;
    totalSavings: number;
    effectiveDiscountPercent: number;
    isMegaDiscountApplied: boolean;
}

export interface Product {
    id: string;
    name: string;
    price: number;
    sellingPrice?: number;
    pricing?: ProductPricingBreakdown;
    rating?: number;
    featuredImage: string;
    mainCategoryName: string;
    slug: string;
    productImages: { imageUrl: string }[];
    summary: string;
    description: string;
    videoUrl?: string;
    discountType: DiscountType;
    discountAmount?: number;
    quantity?: number;
    stock?: string | number | boolean;
    stockStatus?: string;
    isOutOfStock?: boolean;
    inStock?: boolean;
    totalStock?: number;
    sizesString?: string;
    sizeStock?: Record<string, number>;
    productReview?: {
        reviewCount: number;
        ratingAverage: number;
        countFiveStartRating: number;
        countFourStartRating: number;
        countThreeStartRating: number;
        countTwoStartRating: number;
        countOneStartRating: number;
    };
}