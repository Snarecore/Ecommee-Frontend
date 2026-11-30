import { useEffect } from "react";
import { useSetAtom } from "jotai";
import { userAtom, User, userLoadedAtom, authStatusAtom, persistUserSession, stripAuthTokens } from "../store/user-store";
import { getCookie } from "../utils/cookie-utils";
import { getFirebaseAuth } from "../config/firebase";
import { onAuthStateChanged, User as FirebaseUser } from "firebase/auth";
import { getApiBaseUrl } from "@/config/env";

const syncFirebaseWithBackend = async (fbUser: FirebaseUser): Promise<User | null> => {
    try {
        const idToken = await fbUser.getIdToken(true);
        const baseUrl = getApiBaseUrl();
        const res = await fetch(`${baseUrl}/auth/firebase-login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                idToken,
                email: fbUser.email || "",
                name: fbUser.displayName || fbUser.email?.split("@")[0] || "User",
                photoURL: fbUser.photoURL || "",
                firebaseUid: fbUser.uid
            }),
            credentials: "include"
        });

        if (res.ok) {
            const data = await res.json();
            const serverUser = data?.data?.user || data?.data;

            if (serverUser && typeof serverUser === "object") {
                const safeUser: User = {
                    id: serverUser.id || serverUser._id || fbUser.uid,
                    name: serverUser.name || fbUser.displayName || "User",
                    fullName: serverUser.fullName || serverUser.name || fbUser.displayName || "User",
                    email: serverUser.email || fbUser.email || "",
                    role: serverUser.role || "customer",
                    photoURL: fbUser.photoURL || serverUser.photoURL || "",
                    provider: "google"
                };
                return safeUser;
            }
        }
    } catch {
        // ignore error
    }

    return {
        id: fbUser.uid,
        _id: fbUser.uid,
        name: fbUser.displayName || fbUser.email?.split("@")[0] || "User",
        fullName: fbUser.displayName || fbUser.email?.split("@")[0] || "User",
        email: fbUser.email || "",
        photoURL: fbUser.photoURL || "",
        role: "customer",
        provider: "google"
    };
};

const AppInitializer = () => {
    const setUser = useSetAtom(userAtom);
    const setUserLoaded = useSetAtom(userLoadedAtom);
    const setAuthStatus = useSetAtom(authStatusAtom);

    useEffect(() => {
        let isUnmounted = false;

        // Restore fast from cached session if present
        if (typeof window !== "undefined") {
            try {
                const rawUser = getCookie("user") || localStorage.getItem("user") || sessionStorage.getItem("user");
                if (rawUser) {
                    const parsed = typeof rawUser === "string" ? JSON.parse(rawUser.startsWith("%") ? decodeURIComponent(rawUser) : rawUser) : rawUser;
                    if (parsed && (parsed.id || parsed._id || parsed.email)) {
                        // Older builds cached the token here; rewrite the cache without it
                        const cleanUser = stripAuthTokens(parsed as User);
                        persistUserSession(cleanUser);
                        setUser(cleanUser);
                        setAuthStatus("authenticated");
                    }
                }
            } catch {}
        }

        const fetchSession = async () => {
            const baseUrl = getApiBaseUrl();

            try {
                // 1. Check active session via HttpOnly cookie
                const res = await fetch(`${baseUrl}/auth/customer/me`, {
                    method: "GET",
                    credentials: "include"
                });

                if (isUnmounted) return;

                if (res.ok) {
                    const data = await res.json();
                    const userData = data?.data || data?.user;
                    if (userData) {
                        const safeUser: User = {
                            id: userData.id || userData._id,
                            name: userData.name,
                            fullName: userData.fullName || userData.name,
                            email: userData.email,
                            role: userData.role || "customer",
                            photoURL: userData.photoURL || ""
                        };
                        setUser(safeUser);
                        persistUserSession(safeUser);
                        setAuthStatus("authenticated");
                        return;
                    }
                } else if (res.status === 401) {
                    // 2. Try cookie-based refresh token rotation
                    try {
                        const refreshRes = await fetch(`${baseUrl}/auth/refresh-token`, {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            credentials: "include"
                        });

                        if (refreshRes.ok && !isUnmounted) {
                            const refData = await refreshRes.json();
                            const refUser = refData?.user || refData?.data?.user;
                            if (refUser) {
                                const safeUser: User = {
                                    id: refUser.id || refUser._id,
                                    name: refUser.name,
                                    fullName: refUser.fullName || refUser.name,
                                    email: refUser.email,
                                    role: refUser.role || "customer",
                                    photoURL: refUser.photoURL || ""
                                };
                                setUser(safeUser);
                                persistUserSession(safeUser);
                                setAuthStatus("authenticated");
                                return;
                            }
                        }
                    } catch {}

                    // 3. Check if Google/Firebase session can be refreshed
                    const fbInstance = getFirebaseAuth();
                    if (fbInstance?.auth?.currentUser) {
                        const syncedUser = await syncFirebaseWithBackend(fbInstance.auth.currentUser);
                        if (syncedUser && !isUnmounted) {
                            setUser(syncedUser);
                            persistUserSession(syncedUser);
                            setAuthStatus("authenticated");
                            return;
                        }
                    }

                    // The server answered definitively: there is no session. Drop the cached hint
                    // (localStorage / the `user` cookie), which can be stale or hand-made, so a
                    // client-side "signed in" state always reflects a session the backend accepted.
                    if (!isUnmounted) {
                        setUser(null);
                        persistUserSession(null);
                        setAuthStatus("unauthenticated");
                    }
                    return;
                }

                // Server unreachable or erroring: keep a cached session so a blip doesn't log the
                // customer out; every API call is still authorised by the backend.
                if (!isUnmounted) {
                    const rawUser = getCookie("user") || (typeof window !== "undefined" ? localStorage.getItem("user") : null);
                    if (!rawUser) {
                        setUser(null);
                        persistUserSession(null);
                        setAuthStatus("unauthenticated");
                    }
                }
            } catch {
                if (!isUnmounted) {
                    const rawUser = getCookie("user") || (typeof window !== "undefined" ? localStorage.getItem("user") : null);
                    if (!rawUser) {
                        setUser(null);
                        persistUserSession(null);
                        setAuthStatus("unauthenticated");
                    }
                }
            } finally {
                if (!isUnmounted) {
                    setUserLoaded(true);
                }
            }
        };

        fetchSession();

        // Attach Firebase Auth state observer for Google OAuth sessions
        let unsubscribeFirebase: (() => void) | null = null;
        try {
            const fbInstance = getFirebaseAuth();
            if (fbInstance?.auth) {
                unsubscribeFirebase = onAuthStateChanged(fbInstance.auth, async (fbUser) => {
                    if (fbUser && !isUnmounted) {
                        const synced = await syncFirebaseWithBackend(fbUser);
                        if (synced && !isUnmounted) {
                            setUser(synced);
                            persistUserSession(synced);
                            setAuthStatus("authenticated");
                        }
                    }
                });
            }
        } catch {}

        return () => {
            isUnmounted = true;
            if (unsubscribeFirebase) unsubscribeFirebase();
        };
    }, [setUser, setUserLoaded, setAuthStatus]);

    return null;
};

export default AppInitializer;

