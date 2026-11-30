import { postData, getData, ApiErrorResponse } from './api-service';

/** Thrown when the verification API answers with an error, so callers can show the real reason. */
export class VerificationApiError extends Error {
    constructor(message: string, readonly status?: number) {
        super(message);
        this.name = 'VerificationApiError';
    }
}

const isApiError = (res: unknown): res is ApiErrorResponse =>
    Boolean(res && typeof res === 'object' && (res as ApiErrorResponse).error === true);

/** api-service never throws; it returns { error, status, message }. Turn that into an exception. */
const unwrap = <T>(res: unknown, fallbackMessage: string): T => {
    if (isApiError(res)) {
        throw new VerificationApiError(res.message || fallbackMessage, res.status);
    }
    const data = (res as { data?: T })?.data ?? (res as T);
    if (!data) throw new VerificationApiError(fallbackMessage);
    return data;
};

export interface VerificationConfigResponse {
    requireCheckoutOtp: boolean;
    provider: string;
    mockMode: boolean;
    cooldownSeconds: number;
}

export interface VerificationStartResponse {
    challengeId: string;
    phone: string;
    provider: string;
    expiresAt: string;
    mockOtpCode?: string;
}

export interface VerificationConfirmResponse {
    verificationId: string;
    phone: string;
    provider: string;
    verifiedAt: string;
    expiresAt: string;
}

export class CheckoutVerificationService {
    static async getConfig(): Promise<VerificationConfigResponse> {
        try {
            const res = await getData<VerificationConfigResponse>({
                url: 'checkout-verification/config'
            });
            return unwrap<VerificationConfigResponse>(res, 'Verification config unavailable');
        } catch {
            return {
                requireCheckoutOtp: true,
                provider: 'DIRECT',
                mockMode: false,
                cooldownSeconds: 60
            };
        }
    }

    static async startChallenge(phone: string): Promise<VerificationStartResponse> {
        const res = await postData<VerificationStartResponse>({
            url: 'checkout-verification/start',
            body: { phone }
        });
        const data = unwrap<VerificationStartResponse>(res, 'Could not send the verification code. Please try again.');
        if (!data.challengeId || !data.provider) {
            throw new VerificationApiError('Could not send the verification code. Please try again.');
        }
        return data;
    }

    static async confirmVerification(params: {
        phone: string;
        firebaseIdToken?: string;
        otpCode?: string;
        challengeId?: string;
    }): Promise<VerificationConfirmResponse> {
        const res = await postData<VerificationConfirmResponse>({
            url: 'checkout-verification/confirm',
            body: params
        });
        const data = unwrap<VerificationConfirmResponse>(res, 'Verification failed. Please check the code and try again.');
        if (!data.verificationId) {
            throw new VerificationApiError('Verification failed. Please check the code and try again.');
        }
        return data;
    }

    static async claimGuestAccount(params: {
        claimToken: string;
        password: string;
        name?: string;
    }): Promise<any> {
        const res: any = await postData({
            url: 'checkout-verification/claim-account',
            body: params
        });
        return res?.data || res;
    }

    static async trackOrder(orderId: string, phone: string): Promise<any> {
        const res: any = await getData({
            url: `orders/track?orderId=${encodeURIComponent(orderId)}&phone=${encodeURIComponent(phone)}`
        });
        return res?.data || res;
    }
}
