"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { AlertTriangle, Check, ShoppingCart } from "lucide-react";
import {
  branches as demoBranches,
  deliveryFee as demoDeliveryFee,
  orders as seedOrders,
  productsById,
  seedFavorites,
  user,
  type Order,
  type OrderItem,
  type PaymentMethodId,
  type Product,
} from "@/lib/data";
import {
  savedAddresses,
  type AddressKind,
  type SavedAddress,
} from "@/lib/account-data";
import { translate, type Lang, type Vars } from "@/lib/i18n";
import { storageKeys } from "@/lib/storage";
import { canonicalOrderRef, sameOrderRef } from "@/lib/order-ref";
import { isTerminalOrderStatus, normalizeOrderStatus } from "@/lib/orders-types";
import { subscribeOrderUpdates } from "@/lib/order-events";
import {
  apiConfigured,
  apiUrl,
  attachStoredRefresh,
  joinApiUrl,
  authTransport,
  completeProfile as completeProfileRequest,
  fetchBranding,
  fetchDeliveryFeeQuote,
  isFatalRefreshError,
  normalizeEgyptianPhone,
  refreshSession,
  revokeSession,
  splitFullName,
  type CustomerSessionPayload,
  type DeliveryFeeQuote,
  type RestaurantBranding,
} from "@/lib/api";
import { menuApi, menuProduct, TenantApiError } from "@/lib/tenant-menu";
import { loyaltyApi, loyaltyErrorMessage, loyaltyErrorKey, type LoyaltyDashboard, type Redemption } from "@/lib/loyalty";
import { pendingReferralCode, captureReferralFromUrl, clearPendingReferral } from "@/lib/referral";
import {
  couponApi,
  couponErrorMessage,
  customerOrders,
  idempotencyKey,
  loyaltyErrorMessage as loyaltyDiscountMessage,
  orderApi,
  paymentStatusCodeOf,
  ProfileIncompleteError,
  proofErrorMessage,
  uploadPaymentProof,
} from "@/lib/tenant-orders";
import {
  invalidDiscountKind,
  paymentMethodFor,
  type CheckoutAppliedCoupon,
  type CheckoutAppliedLoyaltyReward,
  type CheckoutAppliedOffer,
  type PlaceOrderRequest,
  type PlaceOrderResponse,
  type CheckoutArrivalEta,
  type PreviewOrderRequest,
  type PreviewOrderResponse,
} from "@/lib/orders-types";
import { useOrderQuote } from "@/hooks/use-order-quote";
import { localAccount, rememberLocalAccount } from "@/lib/local-accounts";
import { detachBrowserPushSubscription } from "@/lib/web-push";
import {
  createAuthFetch,
  createRefreshCoordinator,
  createStorageRefreshLock,
  decodeSession,
  grantFromPayload,
  grantFromTokens,
  identityFromPayload,
  sessionNeedsRefresh,
  type AccessGrant,
  type AuthFetch,
  type CustomerSession,
  type RefreshCoordinator,
} from "@/lib/session";
import {
  applyBranding,
  applyBrandingAssets,
  brandingBranches,
  decodeBrandingCache,
  sanitizeBranding,
  type BrandingCache,
  type StoreBranch,
  brandingLogoUrl,
} from "@/lib/branding";
import { setTenantMediaBase } from "@/lib/media";
import { setRuntimeTenantApiBaseUrl } from "@/lib/runtime-tenant";
import { usePersistentState } from "@/hooks/use-persistent-state";
import { LoadingIndicator } from "@/components/loading-indicator";
import { addressApi } from "@/lib/tenant-addresses";

// One page of order history, as the tenant pages it
export type OrderHistory = {
  total: number;
  active: number;
  past: number;
  hasMore: boolean;
  loading: boolean;
};

const EMPTY_ORDER_HISTORY: OrderHistory = { total: 0, active: 0, past: 0, hasMore: false, loading: false };
const ORDERS_PAGE_SIZE = 10;

// The tenant's own arrival window when it gave one, else the screen's default
function etaLabel(
  arrival: CheckoutArrivalEta | null,
  fulfilment: "delivery" | "pickup",
  lang: Lang,
): string {
  if (arrival && Number.isFinite(arrival.minMinutes) && Number.isFinite(arrival.maxMinutes)) {
    return lang === "ar"
      ? `${arrival.minMinutes} - ${arrival.maxMinutes} دقيقة`
      : `${arrival.minMinutes} - ${arrival.maxMinutes} min`;
  }
  if (lang !== "ar") return fulfilment === "delivery" ? "25 - 35 min" : "20 - 30 min";
  return fulfilment === "delivery" ? "25 - 35 دقيقة" : "20 - 30 دقيقة";
}

export type CartLine = {
  key: string;
  productId: string;
  qty: number;
  price: number;
  size?: string;
  extras?: string[];
  // The menu's own add-on ids for the same extras, which is what the order API takes
  addOnIds?: string[];
  note?: string;
};

type AddOptions = {
  qty?: number;
  size?: string;
  extras?: string[];
  addOnIds?: string[];
  note?: string;
  price: number;
};

export type Profile = {
  name: string;
  phone: string;
  email: string;
  avatar: string;
  // The customerId whose session last seeded this identity
  customerId?: string;
};

export type DeliveryDetails = {
  building: string;
  floor: string;
  apartment: string;
  name: string;
  phone: string;
  instructions: string;
};

/**
 * What the cart and checkout screens render. `server` means every line came
 * from POST /api/v1/orders/preview; `local` is the demo transport's own maths,
 * which never runs against the live API.
 */
export type CheckoutTotals = {
  source: "server" | "local";
  originalSubTotal: number;
  offerDiscountAmount: number;
  couponDiscountAmount: number;
  loyaltyDiscountAmount: number;
  deliveryFee: number;
  vatAmount: number | null;
  discountAmount: number;
  totalSavingsAmount: number;
  total: number;
  estimatedLoyaltyPoints: number;
  etaMinutes: { min: number; max: number } | null;
  currency: string | null;
  appliedOffers: CheckoutAppliedOffer[];
  appliedCoupon: CheckoutAppliedCoupon | null;
  appliedLoyaltyReward: CheckoutAppliedLoyaltyReward | null;
};

type AppContextValue = {
  lines: CartLine[];
  count: number;
  subtotal: number;
  // The product behind a cart line: a live menu item when the tenant API is configured
  productById: (productId: string) => Product | undefined;
  addItem: (productId: string, options: AddOptions, product?: Product) => void;
  // product lets a screen hand over the item it is showing
  quickAdd: (productId: string, product?: Product) => void;
  changeQty: (key: string, delta: number) => void;
  removeLine: (key: string) => void;
  clearCart: (silent?: boolean) => void;
  coupon: string | null;
  /** Discount (EGP) the server quoted for the applied coupon; 0 when none. */
  couponDiscount: number;
  // Validates the code on the server; message says why when it is refused
  applyCoupon: (code: string) => Promise<{ ok: true } | { ok: false; message: string }>;
  // Takes the code off the order (the customer removed it, or the server refused it)
  clearCoupon: () => void;
  /** Loyalty opt-in gate from branding; false hides every loyalty surface. */
  loyaltyEnabled: boolean;
  /** One dashboard for every surface: profile, hub and cart read the same balance. */
  loyaltyDashboard: LoyaltyDashboard | null;
  loyaltyDashboardFailed: boolean;
  refreshLoyalty: () => Promise<void>;
  // The claimed voucher (redemption id, not reward id) sent with the order
  rewardRedemptionId: string | null;
  setRewardRedemptionId: (id: string | null, voucher?: Redemption | null) => void;
  orderNote: string;
  setOrderNote: (note: string) => void;
  profile: Profile;
  updateProfile: (patch: Partial<Profile>) => void;
  // Persists the profile against the tenant API when a live session exists
  /** Saves the name (and optional email/referral) and makes it the signed-in customer everywhere. */
  completeProfile: (input: {
    name: string;
    email?: string;
    referralCode?: string | null;
  }) => Promise<void>;
  favorites: string[];
  isFavorite: (id: string) => boolean;
  toggleFavorite: (id: string) => void;
  // The signed-in customer's own balance; 0 for a new account or a signed-out device
  points: number;
  loggedIn: boolean;
  ready: boolean;
  // Who is signed in, from the tenant API
  customer: CustomerSession | null;
  // Whether the access grant is live
  sessionStatus: "signed-out" | "active" | "refreshing" | "recovering";
  loginPromptOpen: boolean;
  loginPromptNext: string | null;
  openLoginPrompt: (next?: string) => void;
  closeLoginPrompt: () => void;
  // Called with the payload /otp/verify answered
  login: (payload?: CustomerSessionPayload | null) => void;
  logout: () => void;
  // Swaps in the saved account for a phone: its own favorites, orders and points
  adoptLocalAccount: (phone: string) => void;
  // fetch for tenant endpoints: attaches the bearer token, refreshes once on a 401
  authFetch: AuthFetch;
  // The current access token for channels authFetch cannot cover (the SignalR hub)
  getAccessToken: () => Promise<string | null>;
  // Tenant identity and palette, or null while running on built-in defaults
  branding: RestaurantBranding | null;
  // Branches the pickup flow can choose between
  branches: StoreBranch[];
  addresses: SavedAddress[];
  /** Resolves with the address the tenant accepted, or null when the save failed. */
  addAddress: (address: SavedAddress) => Promise<SavedAddress | null>;
  removeAddress: (id: string) => void;
  selectedAddressId: string | null;
  selectAddress: (id: string | null) => void;
  selectedBranchId: string;
  selectBranch: (id: string) => void;
  deliveryDetails: DeliveryDetails;
  updateDeliveryDetails: (patch: Partial<DeliveryDetails>) => void;
  orders: Order[];
  /** The tenant's own history counts and paging, once it has answered. */
  orderHistory: OrderHistory;
  /** Asks for the next page of history and appends it. */
  loadMoreOrders: () => void;
  /** Places the order on the tenant API when a customer is signed in. */
  placeOrder: (paymentMethod: PaymentMethodId, proof?: File | null) => Promise<Order | null>;
  /** Uploads or re-uploads a payment proof image for an existing live order. */
  submitOrderProof: (
    order: Pick<Order, "id" | "orderId">,
    file: File,
    retryReason?: string,
    onProgress?: (percent: number) => void,
  ) => Promise<boolean>;
  fulfilment: "delivery" | "pickup";
  setFulfilment: (mode: "delivery" | "pickup") => void;
  // The delivery fee the cart shows
  deliveryFee: number | null;
  /** The server's own waterfall for the current cart, once it has quoted it. */
  checkoutQuote: PreviewOrderResponse | null;
  /** A quote is in flight: keep the last totals on screen, do not show a skeleton. */
  quoteLoading: boolean;
  /** The totals the cart, checkout and order row all read. */
  checkoutTotals: CheckoutTotals;
  toast: (message: string, kind?: ToastKind) => void;
  lang: Lang;
  dir: "rtl" | "ltr";
  setLang: (lang: Lang) => void;
  t: (text: string, vars?: Vars) => string;
};

type ToastKind = "cart" | "info" | "error";

type ToastState = { id: number; message: string; kind: ToastKind } | null;

const AppContext = createContext<AppContextValue | null>(null);

// How long to wait before trying again after a refresh that failed for a reason that
export const TRANSIENT_REFRESH_RETRY_MS = 30_000;

// How many of those retries to spend before admitting the session cannot be kept
export const MAX_TRANSIENT_REFRESH_RETRIES = 3;

// The neutral identity a signed-out device shows. A customer's name, phone and
// email belong to the account that gave them, never to the device they open.
export const seedProfile: Profile = {
  name: "",
  phone: "",
  email: "",
  // No photo ships with an account
  avatar: "",
};

// A live tenant signs in a real customer
const emptyProfile: Profile = { name: "", phone: "", email: "", avatar: "" };

// Decoders: storage is untrusted input, so every domain validates on hydrate

// Nothing about the recipient is known until the customer tells us
const seedDeliveryDetails: DeliveryDetails = {
  building: "",
  floor: "",
  apartment: "",
  name: "",
  phone: "",
  instructions: "",
};

// Live storefronts start blank: the recipient is the logged-in customer
const emptyDeliveryDetails: DeliveryDetails = {
  building: "",
  floor: "",
  apartment: "",
  name: "",
  phone: "",
  instructions: "",
};

const ADDRESS_KINDS = new Set<AddressKind>([
  "home",
  "work",
  "family",
  "cafe",
  "other",
]);
const PAYMENT_METHODS = new Set<PaymentMethodId>([
  "cash",
  "instapay",
  "wallet",
]);
const SAFE_ID = /^[A-Za-z0-9_-]{1,40}$/;

// The demo branch list, shaped like the branding branches the screens accept
const DEMO_BRANCHES: StoreBranch[] = demoBranches.map((branch, index) => ({
  id: branch.id,
  name: branch.name,
  nameAr: branch.name,
  nameEn: branch.name,
  address: branch.address,
  open: branch.open,
  phone: null,
  isPrimary: index === 0,
  distance: branch.distance,
  latitude: null,
  longitude: null,
  workingHours: [],
  deliveryAreas: [],
}));

function limited(value: unknown, max: number): string | undefined {
  return typeof value === "string" ? value.slice(0, max) : undefined;
}

function decodeCart(stored: unknown, fallback: CartLine[]): CartLine[] {
  if (!Array.isArray(stored)) return fallback;
  return stored.flatMap((value) => {
    if (!value || typeof value !== "object") return [];
    const line = value as Record<string, unknown>;
    const productId = limited(line.productId, 80);
    if (!line.key || typeof line.key !== "string" || !productId) return [];
    // Live menu ids are not in the demo catalogue, so the shape is what is // checked here
    const qty =
      typeof line.qty === "number" && Number.isInteger(line.qty) && line.qty > 0
        ? Math.min(line.qty, 99)
        : 1;
    const price =
      typeof line.price === "number" && Number.isFinite(line.price) && line.price > 0
        ? line.price
        : (productsById[productId]?.price ?? 0);
    const extras = Array.isArray(line.extras)
      ? line.extras
          .filter((extra): extra is string => typeof extra === "string")
          .slice(0, 20)
      : undefined;
    return [
      {
        key: line.key.slice(0, 240),
        productId,
        qty,
        price,
        size: limited(line.size, 60),
        extras: extras?.length ? extras : undefined,
        note: limited(line.note, 200),
      },
    ];
  });
}

function decodeFavorites(stored: unknown, fallback: string[]): string[] {
  if (!Array.isArray(stored)) return fallback;
  const seen = new Set<string>();
  return stored.flatMap((id) => {
    if (typeof id !== "string" || !productsById[id] || seen.has(id)) return [];
    seen.add(id);
    return [id];
  });
}

function decodeAuth(stored: unknown): boolean {
  return stored === true;
}

// A balance is a whole, non-negative, safe integer; anything else is the fallback
function decodePoints(stored: unknown, fallback: number): number {
  return typeof stored === "number" &&
    Number.isSafeInteger(stored) &&
    stored >= 0
    ? stored
    : fallback;
}

// The pointer naming whose account the visible data is
function decodeAccountPhone(
  stored: unknown,
  fallback: string | null,
): string | null {
  return typeof stored === "string" && /^\+\d{8,15}$/.test(stored)
    ? stored
    : fallback;
}

function decodeLang(stored: unknown): Lang {
  return stored === "en" ? "en" : "ar";
}

function isSavedAddress(value: unknown): value is SavedAddress {
  if (!value || typeof value !== "object") return false;
  const address = value as Record<string, unknown>;
  return (
    typeof address.id === "string" &&
    address.id.length > 0 &&
    typeof address.title === "string" &&
    typeof address.detail === "string" &&
    typeof address.area === "string" &&
    typeof address.kind === "string" &&
    ADDRESS_KINDS.has(address.kind as AddressKind) &&
    typeof address.lat === "number" &&
    Number.isFinite(address.lat) &&
    Math.abs(address.lat) <= 90 &&
    typeof address.lng === "number" &&
    Number.isFinite(address.lng) &&
    Math.abs(address.lng) <= 180 &&
    (address.lastUsed === undefined || typeof address.lastUsed === "string")
  );
}

function decodeAddresses(
  stored: unknown,
  fallback: SavedAddress[],
): SavedAddress[] {
  if (!Array.isArray(stored)) return fallback;
  const seen = new Set<string>();
  return stored.flatMap((value) => {
    if (!isSavedAddress(value) || seen.has(value.id)) return [];
    seen.add(value.id);
    return [
      {
        id: value.id.slice(0, 80),
        title: value.title.slice(0, 80),
        detail: value.detail.slice(0, 160),
        area: value.area.slice(0, 80),
        kind: value.kind,
        lastUsed: limited(value.lastUsed, 80),
        lat: value.lat,
        lng: value.lng,
        placeType:
          value.placeType === "Apartment" ||
          value.placeType === "Villa" ||
          value.placeType === "Office"
            ? value.placeType
            : undefined,
        street:
          typeof value.street === "string"
            ? value.street.slice(0, 200)
            : undefined,
        buildingName:
          typeof value.buildingName === "string"
            ? value.buildingName.slice(0, 50)
            : null,
        floor:
          typeof value.floor === "string" ? value.floor.slice(0, 20) : null,
        apartmentNumber:
          typeof value.apartmentNumber === "string"
            ? value.apartmentNumber.slice(0, 20)
            : null,
        landmark:
          typeof value.landmark === "string"
            ? value.landmark.slice(0, 500)
            : null,
        branchId: typeof value.branchId === "string" ? value.branchId : null,
        isDefault:
          typeof value.isDefault === "boolean" ? value.isDefault : undefined,
      },
    ];
  });
}

function decodeSelectedAddress(
  stored: unknown,
  fallback: string | null,
): string | null {
  return typeof stored === "string" ? stored : fallback;
}

function decodeSelectedBranch(stored: unknown, fallback: string): string {
  // Tenant branch ids are UUIDs, so the demo list cannot validate this
  return typeof stored === "string" && stored.trim()
    ? stored.trim().slice(0, 80)
    : fallback;
}

function decodeDeliveryDetails(
  stored: unknown,
  fallback: DeliveryDetails,
): DeliveryDetails {
  if (!stored || typeof stored !== "object") return fallback;
  const value = stored as Record<string, unknown>;
  const limits: Record<keyof DeliveryDetails, number> = {
    building: 20,
    floor: 20,
    apartment: 20,
    name: 80,
    phone: 30,
    instructions: 200,
  };
  const next = { ...fallback };
  (Object.keys(limits) as (keyof DeliveryDetails)[]).forEach((key) => {
    if (typeof value[key] === "string")
      next[key] = (value[key] as string).slice(0, limits[key]);
  });
  // Older builds persisted the demo recipient (name/phone from user)
  if (next.name === user.name && next.phone === user.phone) {
    next.name = "";
    next.phone = "";
  }
  return next;
}

function isOrderItem(value: unknown): value is OrderItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.productId === "string" &&
    typeof item.name === "string" &&
    typeof item.qty === "number" &&
    Number.isInteger(item.qty) &&
    item.qty > 0 &&
    typeof item.price === "number" &&
    Number.isFinite(item.price) &&
    item.price >= 0
  );
}

function decodeOrders(stored: unknown, fallback: Order[]): Order[] {
  if (!Array.isArray(stored)) return fallback;
  return stored.flatMap((value) => {
    if (!value || typeof value !== "object") return [];
    const order = value as Record<string, unknown>;
    if (
      typeof order.id !== "string" ||
      !SAFE_ID.test(order.id) ||
      typeof order.title !== "string" ||
      typeof order.description !== "string" ||
      typeof order.total !== "number" ||
      !Number.isFinite(order.total) ||
      order.total < 0 ||
      (order.status !== "preparing" && order.status !== "delivered")
    ) {
      return [];
    }
    const items = Array.isArray(order.items)
      ? order.items.filter(isOrderItem)
      : undefined;
    return [
      {
        id: order.id.slice(0, 40),
        ...(typeof order.orderId === "string" && SAFE_ID.test(order.orderId)
          ? { orderId: order.orderId.slice(0, 64) }
          : {}),
        status: order.status,
        title: order.title.slice(0, 120),
        date: limited(order.date, 120) ?? "",
        description: order.description.slice(0, 300),
        total: order.total,
        image:
          typeof order.image === "string" && order.image.startsWith("/images/")
            ? order.image
            : "/images/burger.webp",
        eta: limited(order.eta, 80),
        items: items?.length ? items : undefined,
        paymentMethod:
          typeof order.paymentMethod === "string" &&
          PAYMENT_METHODS.has(order.paymentMethod as PaymentMethodId)
            ? (order.paymentMethod as PaymentMethodId)
            : undefined,
        ...(typeof order.paymentStatus === "number" &&
        Number.isInteger(order.paymentStatus) &&
        order.paymentStatus >= 0
          ? { paymentStatus: order.paymentStatus }
          : {}),
        fulfilment:
          order.fulfilment === "pickup" || order.fulfilment === "delivery"
            ? order.fulfilment
            : undefined,
        branchId:
          typeof order.branchId === "string" && SAFE_ID.test(order.branchId)
            ? order.branchId
            : undefined,
        address: limited(order.address, 200),
        createdAt:
          typeof order.createdAt === "number" &&
          Number.isFinite(order.createdAt)
            ? order.createdAt
            : undefined,
      },
    ];
  });
}

function decodeCoupon(stored: unknown): string | null {
  return typeof stored === "string" && stored.trim() ? stored.trim() : null;
}

function decodeOrderNote(stored: unknown, fallback: string): string {
  return typeof stored === "string" ? stored.slice(0, 200) : fallback;
}

// A 320px JPEG data URL, what the upload control produces, is around 40 KB
const maxStoredAvatarChars = 300_000;

// Only two kinds of picture are safe to hand to next/image
function usableAvatar(value: unknown): string {
  if (typeof value !== "string" || !value || value === user.avatar) return "";
  if (value.startsWith("data:image/"))
    return value.length <= maxStoredAvatarChars ? value : "";
  return /^\/[\w./-]+$/.test(value) ? value : "";
}

function isProfile(value: unknown): value is Profile {
  if (!value || typeof value !== "object") return false;
  const profile = value as Record<string, unknown>;
  return (
    typeof profile.name === "string" &&
    typeof profile.phone === "string" &&
    typeof profile.email === "string" &&
    typeof profile.avatar === "string" &&
    (profile.customerId === undefined || typeof profile.customerId === "string")
  );
}

function decodeProfile(stored: unknown, fallback: Profile): Profile {
  if (!isProfile(stored)) return fallback;
  return { ...stored, avatar: usableAvatar(stored.avatar) };
}

// Maps a rejected POST /api/v1/orders to the reason the customer needs.
export function placeOrderErrorMessage(error: unknown): string {
  if (error instanceof TenantApiError) {
    const keys = Object.keys(error.errors ?? {}).join(" ");
    if (error.status === 401 || error.status === 403) {
      return "سجّل دخولك تاني وأعد تأكيد الطلب";
    }
    if (keys.includes("BranchClosed")) {
      return "الفرع مقفل دلوقتي، جرّب تاني في مواعيد الشغل";
    }
    if (keys.includes("AreaId") || keys.includes("DeliveryArea")) {
      return "التوصيل مش متاح للعنوان ده حالياً، جرّب الاستلام من الفرع";
    }
    if (keys.includes("InvalidPaymentMethod")) {
      return "طريقة الدفع دي مش متاحة حالياً";
    }
    if (loyaltyErrorKey(error)) {
      return loyaltyErrorMessage(error);
    }
    if (keys.includes("Coupon")) {
      return couponErrorMessage(error);
    }
    if (error.status === 400 && keys.includes("menuItemId")) {
      return "في أصناف في السلة مش تبع منيو المطعم الحالي، احذفها واختار من المنيو.";
    }
  }
  return "تعذر إرسال الطلب، جرّب تاني";
}

// The API's exact payment-method codes (GET /api/v1/payment-methods).
export function apiPaymentMethod(paymentMethod: PaymentMethodId): string {
  // One mapping for the whole app: the same one POST /api/v1/orders sends
  return paymentMethodFor(paymentMethod);
}


export function AppProvider({
  children,
  initialBranding = null,
  initialBrandingEtag = null,
  tenantApiBaseUrl = "",
}: {
  children: ReactNode;
  // Branding the server fetched for this request's tenant, before first paint
  initialBranding?: RestaurantBranding | null;
  initialBrandingEtag?: string | null;
  /** Tenant API host resolved from the request, for direct browser calls. */
  tenantApiBaseUrl?: string;
}) {
  // Client components below render after this line
  if (typeof window !== "undefined")
    setRuntimeTenantApiBaseUrl(tenantApiBaseUrl);
  const [lines, setLines, cartReady] = usePersistentState<CartLine[]>(
    storageKeys.cart,
    [],
    decodeCart,
  );
  // The cart is priced from the tenant's own menu, not from the demo catalogue
  const [liveProducts, setLiveProducts] = useState<Record<string, Product>>({});
  const products = useMemo(
    () => (Object.keys(liveProducts).length ? liveProducts : productsById),
    [liveProducts],
  );
  const productById = useCallback(
    (productId: string) => products[productId],
    [products],
  );
  const [favorites, setFavorites, favoritesReady] = usePersistentState<
    string[]
  >(storageKeys.favorites, authTransport() === "live" ? [] : seedFavorites, decodeFavorites);
  const [authFlag, setAuthFlag, authReady] = usePersistentState<boolean>(
    storageKeys.auth,
    false,
    decodeAuth,
  );
  // Only the identity is persisted
  const storedRefreshToken = useRef<string | null>(null);
  const decodeStoredSession = useCallback(
    (stored: unknown): CustomerSession | null => {
      const parsed = decodeSession(stored);
      storedRefreshToken.current = parsed?.legacyRefreshToken ?? null;
      return parsed?.identity ?? null;
    },
    [],
  );
  const [customer, setCustomer, sessionReady] =
    usePersistentState<CustomerSession | null>(
      storageKeys.session,
      null,
      decodeStoredSession,
    );
  const [grant, setGrant] = useState<AccessGrant | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // When a transient refresh failure should be retried, or null if none is pending
  const [refreshRetryAt, setRefreshRetryAt] = useState<number | null>(null);
  const [brandingCache, setBrandingCache, brandingReady] =
    usePersistentState<BrandingCache | null>(
      storageKeys.branding,
      initialBranding
        ? { etag: initialBrandingEtag, branding: initialBranding }
        : null,
      decodeBrandingCache,
    );
  const [addresses, setAddresses, addressesReady] = usePersistentState<
    SavedAddress[]
  >(storageKeys.addresses, authTransport() === "live" ? [] : savedAddresses, decodeAddresses);
  const [storedSelectedAddressId, setSelectedAddressId, selectedAddressReady] =
    usePersistentState<string | null>(
      storageKeys.selectedAddress,
      authTransport() === "live" ? null : savedAddresses[0].id,
      decodeSelectedAddress,
    );
  const [storedBranchId, setSelectedBranchId, branchReady] =
    usePersistentState<string>(
      storageKeys.selectedBranch,
      DEMO_BRANCHES[0].id,
      decodeSelectedBranch,
    );
  // The tenant's API is the record of what this customer ordered
  const liveTransport = authTransport() === "live";
  const [deliveryDetails, setDeliveryDetails, deliveryDetailsReady] =
    usePersistentState<DeliveryDetails>(
      storageKeys.deliveryDetails,
      liveTransport ? emptyDeliveryDetails : seedDeliveryDetails,
      decodeDeliveryDetails,
    );
  const [orders, setOrders, ordersReady] = usePersistentState<Order[]>(
    storageKeys.orders,
    liveTransport ? [] : seedOrders,
    decodeOrders,
  );
  // The chosen points voucher outlives a reload: a checkout step the customer
  // refreshes keeps the discount the server already quoted for it.
  const [rewardRedemptionId, setRewardRedemptionIdState, rewardRedemptionReady] = usePersistentState<string | null>(
    storageKeys.rewardRedemption,
    null,
    decodeCoupon,
  );
  const [rewardVoucher, setRewardVoucher] = useState<Redemption | null>(null);
  const setRewardRedemptionId = useCallback(
    (id: string | null, voucher?: Redemption | null) => {
      setRewardRedemptionIdState(id);
      setRewardVoucher(id ? (voucher ?? null) : null);
    },
    [setRewardRedemptionIdState],
  );
  const [loyaltyDashboard, setLoyaltyDashboard] = useState<LoyaltyDashboard | null>(null);
  const [loyaltyDashboardFailed, setLoyaltyDashboardFailed] = useState(false);
  const loyaltyLoadedFor = useRef<string | null>(null);
  const loyaltyAutoRetried = useRef(false);
  // The basket, the checkout contact fields and the order note belong to the
  // account that filled them, so the browser remembers whose data this is.
  // Null means nobody has claimed it yet: a guest's own input.
  const [accountOwner, setAccountOwner, accountOwnerReady] = usePersistentState<string | null>(
    storageKeys.accountOwner,
    null,
    decodeCoupon,
  );
  const [coupon, setCoupon, couponReady] = usePersistentState<string | null>(
    storageKeys.coupon,
    null,
    decodeCoupon,
  );
  // The checkout recipient is the logged-in customer: once the session is known
  useEffect(() => {
    if (!customer) return;
    setDeliveryDetails((current) => {
      if (current.name && current.phone) return current;
      return {
        ...current,
        name: current.name || customer.fullName,
        phone: current.phone || customer.phoneNumber,
      };
    });
  }, [customer, setDeliveryDetails]);
  const [orderNote, setOrderNote, orderNoteReady] = usePersistentState<string>(
    storageKeys.orderNote,
    "",
    decodeOrderNote,
  );
  const [profile, setProfile, profileReady] = usePersistentState<Profile>(
    storageKeys.profile,
    authTransport() === "live" ? emptyProfile : seedProfile,
    decodeProfile,
  );
  // The balance the account screen shows
  const [points, setPoints, pointsReady] = usePersistentState<number>(
    storageKeys.points,
    0,
    decodePoints,
  );
  // Whose account the visible favorites, orders and points are
  const [accountPhone, setAccountPhone, accountPhoneReady] = usePersistentState<
    string | null
  >(storageKeys.accountPhone, null, decodeAccountPhone);
  const [lang, setLang, langReady] = usePersistentState<Lang>(
    storageKeys.lang,
    "ar",
    decodeLang,
  );
  const [fulfilment, setFulfilment] = useState<"delivery" | "pickup">(
    "delivery",
  );
  const [loginPromptNext, setLoginPromptNext] = useState<string | null>(null);
  const [toastState, setToastState] = useState<ToastState>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const brandingFetched = useRef(false);
  // The server already fetched this tenant's branding
  const serverBrandingApplied = useRef(false);
  // Mirror of grant for callbacks that must read the token without re-subscribing
  const grantRef = useRef<AccessGrant | null>(null);
  /** The recovery refresh runs once per load, not once per render. */
  const recoveringSession = useRef(false);
  // Collapses a double-tapped logout into one revoke; re-armed by the next login
  const loggingOut = useRef(false);
  /** Failures spent on retries that said nothing about the session itself. */
  const refreshRetries = useRef(0);
  // refreshRetryAt as a callback can read it
  const retryDeadline = useRef<number | null>(null);
  // The one-time legacy-token handover, so the reload refresh can wait for it
  const adoptionPending = useRef<Promise<void> | null>(null);

  const ready =
    cartReady &&
    favoritesReady &&
    authReady &&
    sessionReady &&
    brandingReady &&
    addressesReady &&
    selectedAddressReady &&
    branchReady &&
    deliveryDetailsReady &&
    ordersReady &&
    couponReady &&
    rewardRedemptionReady &&
    accountOwnerReady &&
    orderNoteReady &&
    profileReady &&
    pointsReady &&
    accountPhoneReady &&
    langReady;

  // Storage may reference a deleted address/branch
  const selectedAddressId = addresses.some(
    (address) => address.id === storedSelectedAddressId,
  )
    ? storedSelectedAddressId
    : null;
  const selectedAddress =
    addresses.find((address) => address.id === selectedAddressId) ?? null;
  const [deliveryQuote, setDeliveryQuote] = useState<DeliveryFeeQuote | null>(
    null,
  );
  const selectedAddressLat = selectedAddress?.lat ?? null;
  const selectedAddressLng = selectedAddress?.lng ?? null;
  // The delivery fee is the restaurant's own setting
  useEffect(() => {
    if (
      authTransport() !== "live" ||
      fulfilment !== "delivery" ||
      selectedAddressLat === null ||
      selectedAddressLng === null
    ) {
      setDeliveryQuote(null);
      return;
    }
    let stale = false;
    fetchDeliveryFeeQuote({ lat: selectedAddressLat, lng: selectedAddressLng })
      .then((quote) => {
        if (!stale) setDeliveryQuote(quote);
      })
      .catch(() => {
        if (!stale) setDeliveryQuote(null);
      });
    return () => {
      stale = true;
    };
  }, [fulfilment, selectedAddressLat, selectedAddressLng]);
  const currentDeliveryFee =
    authTransport() === "live"
      ? (deliveryQuote?.deliveryFee ?? null)
      : demoDeliveryFee;
  const branding = brandingCache?.branding ?? null;
  const loyaltyEnabled = branding?.isLoyaltyEnabled === true;
  // A friend's share link (?ref=CODE) is remembered for the onboarding step
  useEffect(() => {
    captureReferralFromUrl(window.location.search);
  }, []);

  // Menu images are storage keys: the tenant's own public prefix
  useEffect(() => {
    setTenantMediaBase(brandingLogoUrl(branding));
  }, [branding]);
  // /api/v1/Branding owns the pickup branches
  const storeBranches = useMemo(() => {
    const tenantBranches = brandingBranches(branding, lang);
    return tenantBranches.length > 0 ? tenantBranches : DEMO_BRANCHES;
  }, [branding, lang]);
  const selectedBranchId = storeBranches.some(
    (branch) => branch.id === storedBranchId,
  )
    ? storedBranchId
    : storeBranches[0].id;

  // Menu items come from the tenant API whenever it is configured
  useEffect(() => {
    if (!apiConfigured()) return;
    let cancelled = false;
    const liveBranchId = branding?.branches?.some(
      (branch) => branch.branchId === selectedBranchId,
    )
      ? selectedBranchId
      : undefined;
    menuApi
      .items({ branchId: liveBranchId, pageSize: 100 })
      .then((page) => {
        if (cancelled) return;
        const map: Record<string, Product> = {};
        for (const item of page.items) {
          // Keep the items this branch has switched off, flagged // isAvailable: false
          map[item.id] = menuProduct(item, lang);
        }
        setLiveProducts(map);
      })
      .catch(() => {
        /* the demo catalogue stays as the fallback */
      });
    return () => {
      cancelled = true;
    };
  }, [branding, lang, selectedBranchId]);

  const loginPromptOpen = loginPromptNext !== null;
  // Two ways in: the local demo flag, or a session issued by the tenant API
  const loggedIn = authFlag || customer !== null;

  // A flag left behind by a demo-era build is not a live session: with no
  // customer identity stored there is nobody to act as, so the flag is stale
  // and the screens must offer sign-in instead of calling the API with no token.
  useEffect(() => {
    if (!ready || authTransport() !== "live" || !authFlag || customer) return;
    setAuthFlag(false);
  }, [ready, authFlag, customer, setAuthFlag]);
  // A pending retry deadline is what separates "waiting for a token" from // "there is no
  const sessionStatus: AppContextValue["sessionStatus"] = refreshing
    ? "refreshing"
    : grant
      ? "active"
      : refreshRetryAt !== null
        ? "recovering"
        : "signed-out";
  const dir = lang === "ar" ? "rtl" : "ltr";
  const t = useCallback(
    (text: string, vars?: Vars) => translate(lang, text, vars),
    [lang],
  );

  // Local account ownership: one phone, one saved history

  // Claims the slot for a phone that just proved itself and shows what that customer
  const adoptLocalAccount = useCallback(
    (phone: string) => {
      if (authTransport() === "live") return;
      const normalized = normalizeEgyptianPhone(phone);
      if (!normalized.replace(/\D/g, "")) return;
      const slot = localAccount(normalized);
      setAccountPhone(normalized);
      setFavorites(slot ? decodeFavorites(slot.favorites, []) : []);
      setOrders(slot ? decodeOrders(slot.orders, []) : []);
      setPoints(slot ? slot.points : 0);
    },
    [setAccountPhone, setFavorites, setOrders, setPoints],
  );

  // The other half of the same promise: once nobody is signed in
  const releaseLocalAccount = useCallback(() => {
    // Nobody is signed in, so no slot owns the screen in any transport.
    setAccountPhone(null);
    if (authTransport() === "live") return;
    setFavorites(seedFavorites);
    setOrders(seedOrders);
    setPoints(0);
  }, [setAccountPhone, setFavorites, setOrders, setPoints]);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
  }, [lang, dir]);

  // Tenant palette: applied by default; set NEXT_PUBLIC_APPLY_TENANT_COLORS=false to keep
  useEffect(() => {
    applyBranding(branding);
    applyBrandingAssets(branding);
  }, [branding]);

  // The server's branding is this request's truth
  useEffect(() => {
    if (!brandingReady || serverBrandingApplied.current) return;
    serverBrandingApplied.current = true;
    if (initialBranding) {
      setBrandingCache({
        etag: initialBrandingEtag,
        branding: initialBranding,
      });
    }
  }, [brandingReady, initialBranding, initialBrandingEtag, setBrandingCache]);

  // A session is the source of truth for who the customer is
  useEffect(() => {
    if (!customer || !sessionReady || !profileReady) return;
    setProfile((current) =>
      current.customerId === customer.customerId
        ? current
        : {
            ...current,
            customerId: customer.customerId,
            name: customer.fullName || current.name,
            phone: customer.phoneNumber || current.phone,
            email: customer.email ?? current.email,
          },
    );
  }, [customer, sessionReady, profileReady, setProfile]);

  // Every change to the visible account data lands in the signed-in customer's own slot
  useEffect(() => {
    if (!ready || !loggedIn || !accountPhone) return;
    if (authTransport() === "live") return;
    rememberLocalAccount(accountPhone, { points, favorites, orders });
  }, [ready, loggedIn, accountPhone, points, favorites, orders]);

  // A load that finds a session but no pointer
  useEffect(() => {
    if (!ready || !loggedIn || accountPhone) return;
    if (authTransport() === "live") return;
    const normalized = normalizeEgyptianPhone(
      customer?.phoneNumber || profile.phone,
    );
    if (!normalized.replace(/\D/g, "")) return;
    if (localAccount(normalized)) {
      adoptLocalAccount(normalized);
      return;
    }
    setAccountPhone(normalized);
  }, [
    ready,
    loggedIn,
    accountPhone,
    customer,
    profile.phone,
    adoptLocalAccount,
    setAccountPhone,
  ]);

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  const toast = useCallback((message: string, kind: ToastKind = "cart") => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToastState({ id: Date.now(), message, kind });
    toastTimer.current = setTimeout(
      () => setToastState(null),
      kind === "error" ? 4500 : 2800,
    );
  }, []);

  // One conditional GET per load: the stored ETag turns a fresh branding into a 304
  useEffect(() => {
    if (
      !apiConfigured() ||
      !brandingReady ||
      brandingFetched.current ||
      initialBranding
    )
      return;
    brandingFetched.current = true;
    fetchBranding({ etag: brandingCache?.etag ?? null })
      .then((result) => {
        if (result.notModified) return;
        const safe = sanitizeBranding(result.branding);
        if (safe) setBrandingCache({ etag: result.etag, branding: safe });
      })
      .catch(() => {
        // Branding is cosmetic and the backend may be unreachable offline
      });
  }, [brandingReady, brandingCache?.etag, initialBranding, setBrandingCache]);

  // Session: one refresh at a time, one token in memory, none in storage

  // /refresh rotates the token on every success and treats a replayed token as theft
  const coordinatorRef = useRef<RefreshCoordinator | null>(null);
  if (!coordinatorRef.current) {
    coordinatorRef.current = createRefreshCoordinator({
      request: () => refreshSession(),
      lock: typeof window === "undefined" ? null : createStorageRefreshLock(),
      onRotated: (next) => {
        grantRef.current = next;
        setGrant(next);
      },
    });
  }

  const applyGrant = useCallback((next: AccessGrant | null) => {
    grantRef.current = next;
    setGrant(next);
  }, []);

  const refreshNow = useCallback(async () => {
    const coordinator = coordinatorRef.current;
    if (!coordinator) throw new Error("session-unavailable");
    setRefreshing(true);
    try {
      const next = await coordinator.refresh();
      // A rotation that worked is proof the session is alive
      refreshRetries.current = 0;
      retryDeadline.current = null;
      setRefreshRetryAt(null);
      return next;
    } finally {
      setRefreshing(false);
    }
  }, []);

  // A refused refresh is the end of the session, not a retry candidate
  const expireSession = useCallback(() => {
    applyGrant(null);
    setCustomer(null);
    setAuthFlag(false);
    if (authTransport() === "live") {
      setAddresses([]);
      setSelectedAddressId(null);
    }
    // An expired session is a sign-out: the account data goes back to the // neutral view
    releaseLocalAccount();
    // The session is over, so a retry that was waiting on it is cancelled // rather than
    refreshRetries.current = 0;
    retryDeadline.current = null;
    setRefreshRetryAt(null);
    toast(t("انتهت الجلسة، سجّل الدخول تاني"), "error");
  }, [
    applyGrant,
    setCustomer,
    setAuthFlag,
    setAddresses,
    setSelectedAddressId,
    releaseLocalAccount,
    toast,
    t,
  ]);

  // Which refresh failures end the session, and which only cost a retry
  const handleRefreshFailure = useCallback(
    (error: unknown) => {
      if (isFatalRefreshError(error)) {
        expireSession();
        return;
      }
      if (retryDeadline.current !== null) return;
      if (refreshRetries.current >= MAX_TRANSIENT_REFRESH_RETRIES) {
        expireSession();
        return;
      }
      refreshRetries.current += 1;
      const deadline = Date.now() + TRANSIENT_REFRESH_RETRY_MS;
      retryDeadline.current = deadline;
      setRefreshRetryAt(deadline);
    },
    [expireSession],
  );

  const authFetch = useMemo<AuthFetch>(
    () =>
      createAuthFetch({
        // The grant is read through a ref so a request already in flight never // retries with
        getGrant: () => grantRef.current,
        refresh: refreshNow,
        onSignedOut: expireSession,
        join: (path) =>
          tenantApiBaseUrl ? joinApiUrl(tenantApiBaseUrl, path) : apiUrl(path),
      }),
    [refreshNow, expireSession, tenantApiBaseUrl],
  );

  // The hub needs the bare token (Bearer on /negotiate, query on the WebSocket)
  const getAccessToken = useCallback(async (): Promise<string | null> => {
    let current = grantRef.current;
    if (!current || sessionNeedsRefresh(current)) {
      try {
        current = await refreshNow();
      } catch (error) {
        // A refused refresh ends the session; a transient failure only costs
        // this attempt, and the retry effects above keep it alive.
        if (isFatalRefreshError(error)) expireSession();
        return null;
      }
    }
    return current?.accessToken ?? null;
  }, [refreshNow, expireSession]);

  // One loyalty dashboard for the whole app: it loads once the session is active and
  // every surface reads the same balance instead of each page fetching its own.
  const refreshLoyalty = useCallback(async () => {
    if (!loyaltyEnabled) {
      setLoyaltyDashboard(null);
      setLoyaltyDashboardFailed(false);
      return;
    }
    try {
      const data = await loyaltyApi.dashboard(authFetch);
      setLoyaltyDashboard(data ?? null);
      // An empty body means the tenant has not attached a program yet, not that we failed
      setLoyaltyDashboardFailed(!data);
    } catch {
      setLoyaltyDashboard(null);
      setLoyaltyDashboardFailed(true);
    }
  }, [authFetch, loyaltyEnabled]);

  useEffect(() => {
    if (!ready || authTransport() !== "live" || !customer || sessionStatus !== "active") return;
    const key = customer.customerId;
    if (loyaltyLoadedFor.current === key) return;
    loyaltyLoadedFor.current = key;
    void refreshLoyalty().then(() => {
      // A 204 can arrive while the tenant is still attaching: one retry, then leave it unknown
      if (!loyaltyAutoRetried.current) {
        loyaltyAutoRetried.current = true;
        setTimeout(() => {
          loyaltyLoadedFor.current = null;
          void refreshLoyalty();
        }, 1200);
      }
    });
  }, [ready, customer, sessionStatus, refreshLoyalty]);

  // Customer addresses belong to the API, not to this device
  useEffect(() => {
    if (
      !ready ||
      authTransport() !== "live" ||
      !customer ||
      sessionStatus !== "active"
    )
      return;
    const customerId = customer.customerId;
    let cancelled = false;
    setAddresses([]);
    setSelectedAddressId(null);
    Promise.all([
      addressApi.list(authFetch),
      addressApi.default(authFetch).catch(() => null),
    ])
      .then(([remote, defaultAddress]) => {
        if (
          !cancelled &&
          grantRef.current &&
          customer?.customerId === customerId
        ) {
          setAddresses(remote);
          const selected =
            defaultAddress ?? remote.find((item) => item.isDefault) ?? null;
          setSelectedAddressId(selected?.id ?? null);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [
    ready,
    customer,
    sessionStatus,
    authFetch,
    setAddresses,
    setSelectedAddressId,
  ]);

  // Order history is the tenant's too: the dashboard is the record of what was
  const [orderHistory, setOrderHistory] = useState<OrderHistory>(EMPTY_ORDER_HISTORY);
  const orderPageRef = useRef(1);

  const loadOrders = useCallback(
    async (page: number, mode: "replace" | "append") => {
      setOrderHistory((current) => ({ ...current, loading: true }));
      try {
        const remote = await orderApi.myOrdersPage(authFetch, {
          pageNumber: page,
          pageSize: ORDERS_PAGE_SIZE,
        });
        const mapped = customerOrders(remote.items, lang);
        setOrders((current) => {
          if (mode === "replace") return mapped;
          const seen = new Set(current.map((entry) => entry.id));
          return [...current, ...mapped.filter((entry) => !seen.has(entry.id))];
        });
        orderPageRef.current = page;
        setOrderHistory({
          total: remote.totalCount,
          active: remote.activeOrdersCount,
          past: remote.pastOrdersCount,
          hasMore: remote.hasNextPage,
          loading: false,
        });
      } catch {
        setOrderHistory((current) => ({ ...current, loading: false }));
      }
    },
    [authFetch, lang, setOrders],
  );

  useEffect(() => {
    if (
      !ready ||
      authTransport() !== "live" ||
      !customer ||
      sessionStatus !== "active"
    )
      return;
    const customerId = customer.customerId;
    let cancelled = false;
    setOrders([]);
    setOrderHistory(EMPTY_ORDER_HISTORY);
    orderPageRef.current = 1;
    orderApi
      .myOrdersPage(authFetch, { pageNumber: 1, pageSize: ORDERS_PAGE_SIZE })
      .then((remote) => {
        if (!cancelled && grantRef.current && customer?.customerId === customerId) {
          setOrders(customerOrders(remote.items, lang));
          setOrderHistory({
            total: remote.totalCount,
            active: remote.activeOrdersCount,
            past: remote.pastOrdersCount,
            hasMore: remote.hasNextPage,
            loading: false,
          });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [ready, customer, sessionStatus, authFetch, lang, setOrders]);

  // A pushed order update lands on the card the customer is already looking at,
  // and a rejected receipt says so where the customer will see it
  useEffect(() => {
    return subscribeOrderUpdates((event) => {
      const matches = (order: Order) =>
        sameOrderRef(order.id, event.orderId) ||
        sameOrderRef(order.orderId, event.orderId) ||
        (event.orderNumber ? sameOrderRef(order.id, event.orderNumber) : false);
      setOrders((current) =>
        current.map((order) => {
          if (!matches(order)) return order;
          const status = event.status ? normalizeOrderStatus(event.status) : null;
          return {
            ...order,
            ...(status ? { apiStatus: status, status: isTerminalOrderStatus(status) ? "delivered" : "preparing" } : {}),
            ...(event.status ? { isActive: !isTerminalOrderStatus(event.status) } : {}),
            ...(event.paymentStatus
              ? { paymentStatus: paymentStatusCodeOf(event.paymentStatus) }
              : {}),
            ...(event.requiresPaymentProofAction ? { requiresPaymentProofAction: true } : {}),
            ...(event.paymentStatus && event.paymentStatus !== "ProofRejected"
              ? { requiresPaymentProofAction: event.requiresPaymentProofAction }
              : {}),
          } as Order;
        }),
      );
      if (event.paymentStatus === "ProofRejected") {
        toast(
          t(
            event.rejectionReason
              ? "الإيصال اترفض: {reason} — ارفع صورة تانية من صفحة الطلب"
              : "الإيصال اترفض — ارفع صورة تانية من صفحة الطلب",
            event.rejectionReason ? { reason: event.rejectionReason } : undefined,
          ),
          "error",
        );
      }
    });
  }, [setOrders, t, toast]);

  const loadMoreOrders = useCallback(() => {
    setOrderHistory((current) => {
      if (current.hasMore && !current.loading) void loadOrders(orderPageRef.current + 1, "append");
      return current;
    });
  }, [loadOrders]);

  // An older build kept the refresh token in localStorage
  useEffect(() => {
    if (!sessionReady || !customer) return;
    const legacy = storedRefreshToken.current;
    if (!legacy || authTransport() === "demo") return;
    // One-shot by design: the stored session has already been rewritten with // the
    storedRefreshToken.current = null;
    const pending = attachStoredRefresh(legacy)
      .then(() => undefined)
      .catch(() => {
        // A failed adoption costs a sign-in, not a security promise
      });
    adoptionPending.current = pending;
    // Dropped as soon as it lands, so the proactive effect below can resume
    void pending.finally(() => {
      if (adoptionPending.current === pending) adoptionPending.current = null;
    });
  }, [customer, sessionReady]);

  // A reload keeps the identity but not the access token, which now lives only in memory
  useEffect(() => {
    if (!sessionReady || !customer || recoveringSession.current) return;
    if (authTransport() === "demo") return;
    if (grant) return;
    recoveringSession.current = true;
    void (adoptionPending.current ?? Promise.resolve())
      .then(() => refreshNow())
      .catch(handleRefreshFailure);
  }, [customer, grant, sessionReady, refreshNow, handleRefreshFailure]);

  // Access tokens refresh a minute before they expire, once per expiry window
  useEffect(() => {
    if (!customer || authTransport() === "demo") return;
    if (adoptionPending.current) return;
    if (refreshRetryAt !== null) return;
    if (!sessionNeedsRefresh(grant)) return;
    let cancelled = false;
    refreshNow().catch((error) => {
      if (!cancelled) handleRefreshFailure(error);
    });
    return () => {
      cancelled = true;
    };
  }, [customer, grant, refreshNow, handleRefreshFailure, refreshRetryAt]);

  // The backoff itself: clearing the deadline re-runs the effects above
  useEffect(() => {
    if (refreshRetryAt === null) return;
    const timer = setTimeout(
      () => {
        // The window is over: mark it spent so the next failure is allowed to // schedule one
        retryDeadline.current = null;
        setRefreshRetryAt(null);
      },
      Math.max(0, refreshRetryAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [refreshRetryAt]);

  const addItem = useCallback(
    (productId: string, options: AddOptions, shown?: Product) => {
      const product = products[productId] ?? shown;
      if (!product) return;
      if (product.isAvailable === false) {
        toast(t("هذا الصنف غير متاح في الفرع المحدد"), "error");
        return;
      }
      const size = options.size ?? "";
      const extras = options.extras?.length ? [...options.extras].sort() : [];
      const addOnIds = options.addOnIds?.length ? [...options.addOnIds].sort() : [];
      const note = options.note?.trim() ?? "";
      const key = [productId, size, extras.join("+"), addOnIds.join("+"), note]
        .filter(Boolean)
        .join("|");
      setLines((current) => {
        const existing = current.find((line) => line.key === key);
        if (existing) {
          return current.map((line) =>
            line.key === key
              ? { ...line, qty: line.qty + (options.qty ?? 1) }
              : line,
          );
        }
        return [
          ...current,
          {
            key,
            productId,
            qty: options.qty ?? 1,
            price: options.price,
            size: size || undefined,
            extras: extras.length ? extras : undefined,
            addOnIds: addOnIds.length ? addOnIds : undefined,
            note: note || undefined,
          },
        ];
      });
      toast(t("تمت إضافة {name} إلى السلة", { name: t(product.name) }));
    },
    [products, toast, t, setLines],
  );

  const quickAdd = useCallback(
    (productId: string, shown?: Product) => {
      const product = products[productId] ?? shown;
      if (!product) return;
      addItem(
        productId,
        {
          price: product.price,
          size: product.category === "burger" ? "ساندوتش فقط" : undefined,
        },
        product,
      );
    },
    [addItem, products],
  );

  const changeQty = useCallback(
    (key: string, delta: number) => {
      setLines((current) =>
        current.flatMap((line) => {
          if (line.key !== key) return [line];
          const nextQty = line.qty + delta;
          return nextQty <= 0 ? [] : [{ ...line, qty: nextQty }];
        }),
      );
    },
    [setLines],
  );

  const removeLine = useCallback(
    (key: string) => {
      setLines((current) => current.filter((line) => line.key !== key));
    },
    [setLines],
  );

  const clearCart = useCallback(
    (silent = false) => {
      setLines([]);
      setCoupon(null);
      setRewardRedemptionId(null);
      setOrderNote("");
      if (!silent) toast(t("تم تفريغ السلة"));
    },
    [toast, t, setLines, setCoupon, setOrderNote, setRewardRedemptionId],
  );

  // Everything this browser keeps for one customer, dropped in one place so a
  // new account never inherits a field of the last one's checkout
  const releaseAccountData = useCallback(
    (next: { fullName: string; phoneNumber: string } | null) => {
      clearCart(true);
      setDeliveryDetails({
        ...emptyDeliveryDetails,
        ...(next ? { name: next.fullName, phone: next.phoneNumber } : {}),
      });
      setOrderNote("");
      // Favourites are this device's own list until another account arrives;
      // they are dropped for that account, not for the sign-out itself
      if (next) setFavorites([]);
    },
    [clearCart, setDeliveryDetails, setOrderNote, setFavorites],
  );

  const updateProfile = useCallback(
    (patch: Partial<Profile>) => {
      setProfile((current) => ({ ...current, ...patch }));
    },
    [setProfile],
  );

  const completeProfile = useCallback(
    async (input: { name: string; email?: string; referralCode?: string | null }) => {
      const name = input.name.trim();
      const email = (input.email ?? "").trim();
      const referralCode = input.referralCode?.trim() || null;

      // The demo path has no server row, so the stored profile is the record.
      if (authTransport() !== "live" || !customer) {
        updateProfile({ name, email: email || profile.email });
        return;
      }

      let grant = grantRef.current;
      if (!grant || sessionNeedsRefresh(grant)) grant = await refreshNow();

      const { firstName, lastName } = splitFullName(name);
      const result = await completeProfileRequest({
        accessToken: grant.accessToken,
        firstName,
        lastName,
        email,
        referralCode: loyaltyEnabled ? (referralCode ?? pendingReferralCode()) : null,
      });
      clearPendingReferral();

      // Completion rotates the pair, so the in-memory grant has to move with it
      const nextGrant = grantFromTokens(result.session);
      if (nextGrant) applyGrant(nextGrant);

      const next: CustomerSession = {
        customerId: result.profile.customerId || customer.customerId,
        phoneNumber: result.profile.phoneNumber ?? customer.phoneNumber,
        fullName: result.profile.fullName ?? name,
        email: result.profile.email ?? (email || null),
      };
      setCustomer(next);
      setProfile((current) => ({
        ...current,
        customerId: next.customerId || current.customerId,
        name: next.fullName || current.name,
        phone: next.phoneNumber || current.phone,
        email: next.email ?? current.email,
      }));
    },
    [
      applyGrant,
      customer,
      loyaltyEnabled,
      loyaltyDashboard,
      loyaltyDashboardFailed,
      refreshLoyalty,
      profile.email,
      refreshNow,
      setCustomer,
      setProfile,
      updateProfile,
    ],
  );

  const isFavorite = useCallback(
    (id: string) => favorites.includes(id),
    [favorites],
  );

  const toggleFavorite = useCallback(
    (id: string) => {
      setFavorites((current) => {
        const exists = current.includes(id);
        toast(
          t(exists ? "تمت الإزالة من المفضلة" : "تمت الإضافة إلى المفضلة"),
          "info",
        );
        return exists
          ? current.filter((item) => item !== id)
          : [...current, id];
      });
    },
    [toast, t, setFavorites],
  );

  const openLoginPrompt = useCallback(
    (next: string = "/cart") => setLoginPromptNext(next),
    [],
  );
  const closeLoginPrompt = useCallback(() => setLoginPromptNext(null), []);

  const login = useCallback(
    (payload?: CustomerSessionPayload | null) => {
      // Re-arm logout: it is deliberately once-per-session so a double tap // cannot fire two
      loggingOut.current = false;
      if (payload) {
        // A session from the API is the source of truth
        const next = identityFromPayload(payload);
        applyGrant(grantFromPayload(payload));
        setCustomer(next);
        setAuthFlag(false);
        if (authTransport() === "live") {
          setAddresses([]);
          setSelectedAddressId(null);
        }
        // The number that just verified owns the history
        adoptLocalAccount(next.phoneNumber);
        // A sign-in always starts a new recovery window
        recoveringSession.current = true;
        // A fresh session gets a fresh retry budget rather than inheriting the // one the
        refreshRetries.current = 0;
        setRefreshRetryAt(null);
      } else {
        setAuthFlag(true);
      }
      setLoginPromptNext(null);
      toast(t("تم تسجيل الدخول بنجاح"), "info");
    },
    [
      toast,
      t,
      applyGrant,
      setCustomer,
      setAuthFlag,
      setAddresses,
      setSelectedAddressId,
      adoptLocalAccount,
    ],
  );

  const logout = useCallback(() => {
    // The local clear is unconditional and synchronous
    if (loggingOut.current) return;
    loggingOut.current = true;
    // The push subscription dies before the token does: after this line the
    // backend can no longer reach this browser, and the row is gone while the
    // bearer token still authenticates the DELETE
    void detachBrowserPushSubscription(authFetch).catch(() => undefined);
    if (authTransport() !== "demo") {
      void revokeSession().catch(() => undefined);
    }
    applyGrant(null);
    setCustomer(null);
    setAuthFlag(false);
    if (authTransport() === "live") {
      setAddresses([]);
      setSelectedAddressId(null);
    }
    // The basket, its discounts, the checkout contact fields and the note all
    // belonged to that customer: a guest must never find them here
    releaseAccountData(null);
    setAccountOwner(null);
    // The account belonged to that customer
    setProfile(seedProfile);
    // And the same for what they saved: their history stays in their own slot // for their
    releaseLocalAccount();
    // The next sign-in on this page load earns its own recovery refresh.
    recoveringSession.current = false;
    // And no refresh from the account that just left may fire afterwards.
    refreshRetries.current = 0;
    adoptionPending.current = null;
    setRefreshRetryAt(null);
    toast(t("تم تسجيل الخروج"), "info");
  }, [
    toast,
    t,
    applyGrant,
    setCustomer,
    setAuthFlag,
    setAddresses,
    setSelectedAddressId,
    setProfile,
    releaseLocalAccount,
    authFetch,
    releaseAccountData,
    setAccountOwner,
  ]);

  // One rule for whose data this is, applied wherever the session changes:
  // a guest basket is adopted by the account that signs in, a basket left behind
  // by another account is dropped, and a basket whose owner has signed out is
  // never shown to the next visitor. The demo transport has no accounts to tell
  // apart, so it keeps its single basket.
  useEffect(() => {
    if (!ready || authTransport() !== "live") return;
    // A session that is still being refreshed or recovered has not ended
    if (sessionStatus === "refreshing" || sessionStatus === "recovering") return;
    if (customer) {
      if (accountOwner === customer.customerId) return;
      // Another account's basket, contact fields and note must never surface here
      if (accountOwner !== null) releaseAccountData(customer);
      setAccountOwner(customer.customerId);
      return;
    }
    if (accountOwner !== null) {
      releaseAccountData(null);
      setAccountOwner(null);
    }
  }, [ready, customer, sessionStatus, accountOwner, releaseAccountData, setAccountOwner]);

  const addAddress = useCallback(
    async (address: SavedAddress): Promise<SavedAddress | null> => {
      if (authTransport() === "live" && customer) {
        return addressApi
          .create(authFetch, {
            placeType:
              address.placeType ??
              (address.kind === "work"
                ? "Office"
                : address.kind === "family"
                  ? "Villa"
                  : "Apartment"),
            label: address.title.slice(0, 50),
            street: (address.street ?? address.detail).slice(0, 200),
            latitude: address.lat,
            longitude: address.lng,
            buildingName: address.buildingName?.slice(0, 50),
            floor:
              address.placeType === "Apartment" ||
              (!address.placeType &&
                address.kind !== "family" &&
                address.kind !== "work")
                ? address.floor?.slice(0, 20)
                : undefined,
            apartmentNumber:
              address.placeType === "Apartment" ||
              (!address.placeType &&
                address.kind !== "family" &&
                address.kind !== "work")
                ? address.apartmentNumber?.slice(0, 20)
                : undefined,
            landmark: address.landmark?.slice(0, 500),
            isDefault: addresses.length === 0,
          })
          .then((created) => {
            setAddresses((current) => [
              created,
              ...current.filter((item) => item.id !== created.id),
            ]);
            setSelectedAddressId(created.id);
            return created;
          })
          .catch(() => {
            // The caller decides where the customer goes next; a refused save
            // must not read as a saved address.
            toast(
              t("تعذر حفظ العنوان. تحقق من البيانات وحاول مرة أخرى"),
              "error",
            );
            return null;
          });
      }
      setAddresses((current) => {
        const withoutDuplicate = current.filter(
          (item) => item.id !== address.id,
        );
        return [...withoutDuplicate, address];
      });
      setSelectedAddressId(address.id);
      toast(t("تم حفظ العنوان بنجاح"), "info");
      return address;
    },
    [
      toast,
      t,
      setAddresses,
      setSelectedAddressId,
      addresses.length,
      authFetch,
      customer,
    ],
  );

  const removeAddress = useCallback(
    (id: string) => {
      setAddresses((current) => current.filter((address) => address.id !== id));
      setSelectedAddressId((current) => (current === id ? null : current));
      toast(t("تم حذف العنوان"), "info");
    },
    [toast, t, setAddresses, setSelectedAddressId],
  );

  const selectAddress = useCallback(
    (id: string | null) => {
      if (id && authTransport() === "live" && customer) {
        void addressApi
          .setDefault(authFetch, id)
          .then((updated) => {
            setAddresses((current) =>
              current.map((item) => ({
                ...item,
                isDefault: item.id === updated.id,
              })),
            );
            setSelectedAddressId(updated.id);
          })
          .catch(() => toast(t("تعذر تعيين العنوان الافتراضي"), "error"));
        return;
      }
      setSelectedAddressId(id);
    },
    [authFetch, customer, setAddresses, setSelectedAddressId, t, toast],
  );

  const selectBranch = useCallback(
    (id: string) => {
      if (storeBranches.some((branch) => branch.id === id))
        setSelectedBranchId(id);
    },
    [setSelectedBranchId, storeBranches],
  );

  const updateDeliveryDetails = useCallback(
    (patch: Partial<DeliveryDetails>) => {
      setDeliveryDetails((current) => {
        const next = { ...current };
        (Object.keys(patch) as (keyof DeliveryDetails)[]).forEach((key) => {
          const value = patch[key];
          if (typeof value === "string") {
            next[key] = value.slice(0, key === "instructions" ? 200 : 80);
          }
        });
        return next;
      });
    },
    [setDeliveryDetails],
  );

  const count = useMemo(
    () => lines.reduce((total, line) => total + line.qty, 0),
    [lines],
  );
  const subtotal = useMemo(
    () => lines.reduce((total, line) => total + line.price * line.qty, 0),
    [lines],
  );

  // The server owns coupons: the code is checked and the discount quoted by POST
  const couponFee = fulfilment === "delivery" ? (currentDeliveryFee ?? 0) : 0;
  // The quoted discount belongs to one exact (code, subtotal, fee). A quote
  // that no longer matches the cart is never shown or sent as a discount, so
  // editing the cart cannot leave an old discount on a new total.
  const [couponQuote, setCouponQuote] = useState<{ key: string; amount: number } | null>(null);
  const couponKey = coupon ? `${coupon.toUpperCase()}|${subtotal}|${couponFee}` : "";
  // What POST /api/v1/coupons/validate said about the code, for the guest cart
  // and for the field feedback while the full quote is still loading.
  const validatedCouponDiscount = useMemo(() => {
    if (!coupon || !couponQuote || couponQuote.key !== couponKey) return 0;
    // One discount per order, never more than the order itself
    return Math.min(Math.max(0, couponQuote.amount), subtotal + couponFee);
  }, [coupon, couponQuote, couponKey, subtotal, couponFee]);
  useEffect(() => {
    if (!coupon || subtotal <= 0 || authTransport() !== "live") {
      setCouponQuote(null);
      return;
    }
    let stale = false;
    const key = couponKey;
    couponApi
      .validate(coupon, subtotal, couponFee)
      .then((quote) => {
        if (!stale) setCouponQuote({ key, amount: Math.max(0, Number(quote.totalDiscountAmount) || 0) });
      })
      .catch((error) => {
        if (stale) return;
        setCouponQuote(null);
        // A coupon the server no longer accepts (deactivated, expired, used up)
        if (error instanceof TenantApiError) {
          setCoupon(null);
          toast(t(couponErrorMessage(error)), "info");
        }
      });
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coupon, subtotal, couponFee]);

  const clearCoupon = useCallback(() => {
    setCoupon(null);
  }, [setCoupon]);

  const applyingCoupon = useRef(false);
  const applyCoupon = useCallback(
    async (code: string): Promise<{ ok: true } | { ok: false; message: string }> => {
      const trimmed = code.trim();
      if (!trimmed) return { ok: false, message: "اكتب كود الخصم الأول" };
      if (authTransport() !== "live") {
        return { ok: false, message: "كود الخصم غير صحيح" };
      }
      // Applying the code that is already on the order changes nothing
      if (coupon && coupon.toUpperCase() === trimmed.toUpperCase()) return { ok: true };
      // Repeated taps or parallel calls while one check is running are ignored
      if (applyingCoupon.current) return { ok: false, message: "جاري التحقق من كود الخصم" };
      applyingCoupon.current = true;
      try {
        const quote = await couponApi.validate(trimmed, subtotal, couponFee);
        const applied = quote.code || trimmed.toUpperCase();
        setCouponQuote({
          key: `${applied.toUpperCase()}|${subtotal}|${couponFee}`,
          amount: Math.max(0, Number(quote.totalDiscountAmount) || 0),
        });
        // The one coupon slot: a new code replaces the old one, never adds to it
        setCoupon(applied);
        return { ok: true };
      } catch (error) {
        return { ok: false, message: couponErrorMessage(error) };
      } finally {
        applyingCoupon.current = false;
      }
    },
    [coupon, setCoupon, subtotal, couponFee],
  );

  // The quote request. It needs a signed-in customer (the endpoint is
  // CustomerOnly) and a place to deliver to or a branch to collect from; without
  // either there is nothing the server could price.
  const checkoutRequest = useMemo<PreviewOrderRequest | null>(() => {
    if (!liveTransport || !customer || lines.length === 0) return null;
    const items = lines.map((line) => ({
      menuItemId: line.productId,
      itemSizeId:
        products[line.productId]?.sizes?.find((size) => size.label === line.size)?.id ?? null,
      quantity: line.qty,
      addOnIds: [] as string[],
    }));
    const discounts = {
      couponCode: coupon ?? null,
      rewardRedemptionId: loyaltyEnabled && rewardRedemptionId ? rewardRedemptionId : null,
    };
    if (fulfilment === "pickup") {
      const branch =
        storeBranches.find((item) => item.id === selectedBranchId) ?? storeBranches[0];
      if (!branch) return null;
      return {
        fulfilmentType: "Pickup",
        branchId: branch.id,
        latitude: null,
        longitude: null,
        items,
        ...discounts,
      };
    }
    const address = addresses.find((item) => item.id === selectedAddressId) ?? null;
    if (!address || typeof address.lat !== "number" || typeof address.lng !== "number") return null;
    return {
      fulfilmentType: "Delivery",
      branchId: null,
      latitude: address.lat,
      longitude: address.lng,
      items,
      ...discounts,
    };
  }, [
    addresses,
    coupon,
    customer,
    fulfilment,
    lines,
    liveTransport,
    loyaltyEnabled,
    products,
    rewardRedemptionId,
    selectedAddressId,
    selectedBranchId,
    storeBranches,
  ]);

  // A quantity drop can push the cart under a coupon's minimum or take a
  // voucher's target item away. The server names which one in a 422; the cart
  // drops that discount and says why, then the quote runs again cleanly.
  const handleQuoteRefused = useCallback(
    (error: unknown) => {
      if (!(error instanceof TenantApiError)) return;
      const kind = invalidDiscountKind(error.status, error.errors);
      if (kind === "coupon" && coupon) {
        setCoupon(null);
        toast(t(couponErrorMessage(error)), "info");
        return;
      }
      if (kind === "loyalty" && rewardRedemptionId) {
        setRewardRedemptionId(null);
        toast(t(loyaltyDiscountMessage(error)), "info");
      }
    },
    [coupon, rewardRedemptionId, setCoupon, setRewardRedemptionId, t, toast],
  );

  const { quote: checkoutQuote, loading: quoteLoading } = useOrderQuote({
    enabled: checkoutRequest !== null,
    request: checkoutRequest,
    authFetch,
    onRefused: handleQuoteRefused,
  });

  // Once the server has quoted the cart, its coupon line is the discount; the
  // validated amount only covers the guest cart and the moment before the quote.
  const couponDiscount = checkoutQuote
    ? checkoutQuote.couponDiscountAmount
    : validatedCouponDiscount;

  const checkoutTotals = useMemo<CheckoutTotals>(() => {
    if (checkoutQuote) {
      return {
        source: "server",
        originalSubTotal: checkoutQuote.originalSubTotal,
        offerDiscountAmount: checkoutQuote.offerDiscountAmount,
        couponDiscountAmount: checkoutQuote.couponDiscountAmount,
        loyaltyDiscountAmount: checkoutQuote.loyaltyDiscountAmount,
        deliveryFee: checkoutQuote.deliveryFee,
        vatAmount: checkoutQuote.vatAmount,
        discountAmount: checkoutQuote.discountAmount,
        totalSavingsAmount: checkoutQuote.totalSavingsAmount,
        total: checkoutQuote.payableAmount,
        estimatedLoyaltyPoints: checkoutQuote.estimatedLoyaltyPoints,
        etaMinutes: checkoutQuote.estimatedArrival
          ? {
              min: checkoutQuote.estimatedArrival.minMinutes,
              max: checkoutQuote.estimatedArrival.maxMinutes,
            }
          : null,
        currency: checkoutQuote.currency,
        appliedOffers: checkoutQuote.appliedOffers ?? [],
        appliedCoupon: checkoutQuote.appliedCoupon ?? null,
        appliedLoyaltyReward: checkoutQuote.appliedLoyaltyReward ?? null,
      };
    }
    // The demo transport (or a guest / pre-address cart before /orders/preview
    // can run) falls back to validated coupon + selected loyalty voucher math.
    const discount = coupon ? validatedCouponDiscount : 0;
    const fee = fulfilment === "delivery" && subtotal > 0 ? (currentDeliveryFee ?? 0) : 0;
    const afterCoupon = Math.max(0, subtotal - discount);
    let loyaltyDiscount = 0;
    if (loyaltyEnabled && rewardRedemptionId && rewardVoucher) {
      const meetsMin =
        rewardVoucher.minOrderSubTotal == null || subtotal >= rewardVoucher.minOrderSubTotal;
      if (meetsMin) {
        if (rewardVoucher.rewardType === "FixedDiscountVoucher") {
          loyaltyDiscount = Math.min(afterCoupon, Math.max(0, Number(rewardVoucher.discountValue) || 0));
        } else if (rewardVoucher.rewardType === "PercentageDiscountVoucher") {
          const pct = Math.max(0, Number(rewardVoucher.discountValue) || 0);
          const raw = (afterCoupon * pct) / 100;
          const capped =
            rewardVoucher.maxDiscountAmount != null
              ? Math.min(raw, Math.max(0, Number(rewardVoucher.maxDiscountAmount) || 0))
              : raw;
          loyaltyDiscount = Math.min(afterCoupon, capped);
        } else if (rewardVoucher.rewardType === "FreeDeliveryVoucher" && fulfilment === "delivery") {
          loyaltyDiscount = Math.min(
            fee,
            rewardVoucher.discountValue != null ? Math.max(0, Number(rewardVoucher.discountValue)) : fee,
          );
        }
      }
    }
    const combinedDiscount = discount + loyaltyDiscount;
    return {
      source: "local",
      originalSubTotal: subtotal,
      offerDiscountAmount: 0,
      couponDiscountAmount: discount,
      loyaltyDiscountAmount: loyaltyDiscount,
      deliveryFee: fee,
      vatAmount: null,
      discountAmount: combinedDiscount,
      totalSavingsAmount: combinedDiscount,
      total: Math.max(0, subtotal + fee - combinedDiscount),
      estimatedLoyaltyPoints: 0,
      etaMinutes: null,
      currency: null,
      appliedOffers: [],
      appliedCoupon: null,
      appliedLoyaltyReward:
        loyaltyEnabled && rewardRedemptionId && rewardVoucher
          ? {
              redemptionId: rewardRedemptionId,
              rewardId: rewardVoucher.rewardId,
              titleAr: rewardVoucher.titleAr,
              titleEn: rewardVoucher.titleEn,
              rewardType: rewardVoucher.rewardType,
              pointsSpent: rewardVoucher.pointsSpent,
              productDiscountAmount:
                rewardVoucher.rewardType === "FreeDeliveryVoucher" ? 0 : loyaltyDiscount,
              deliveryDiscountAmount:
                rewardVoucher.rewardType === "FreeDeliveryVoucher" ? loyaltyDiscount : 0,
              totalDiscountAmount: loyaltyDiscount,
            }
          : null,
    };
  }, [
    checkoutQuote,
    coupon,
    currentDeliveryFee,
    fulfilment,
    loyaltyEnabled,
    rewardRedemptionId,
    rewardVoucher,
    subtotal,
    validatedCouponDiscount,
  ]);

  // One checkout attempt keeps one Idempotency-Key, so a retry after a timeout
  // or a second tap cannot create a second order that spends the coupon again
  const placingOrder = useRef(false);
  const orderAttempt = useRef<{ fingerprint: string; key: string } | null>(null);

  const placeOrder = useCallback(
    async (paymentMethod: PaymentMethodId, proof?: File | null): Promise<Order | null> => {
      if (lines.length === 0) return null;
      if (placingOrder.current) return null;
      if (lines.some((line) => products[line.productId]?.isAvailable === false)) {
        toast(t("في أصناف في السلة مش متاحة في الفرع ده. احذفها أو اختار فرع تاني عشان تكمل."), "error");
        return null;
      }

      const now = Date.now();
      const items: OrderItem[] = lines.map((line) => ({
        productId: line.productId,
        name: products[line.productId]?.name ?? line.productId,
        qty: line.qty,
        price: line.price,
        size: line.size,
        extras: line.extras,
        note: line.note,
      }));
      const address =
        addresses.find((item) => item.id === selectedAddressId) ?? null;
      const branch =
        storeBranches.find((item) => item.id === selectedBranchId) ??
        storeBranches[0];
      const separator = lang === "ar" ? "، " : ", ";
      const deliveryAddress = address
        ? `${t(address.area)}${separator}${t(address.detail)}`
        : t(user.address);
      const latestId = orders.reduce(
        (max, order) =>
          /^\d+$/.test(order.id) ? Math.max(max, Number(order.id)) : max,
        10000,
      );
      // A signed-in customer's order is placed on the tenant API
      let serverId: string | null = null;
      let placedOrder: PlaceOrderResponse | null = null;
      let proofFailed = false;
      if (customer && authTransport() === "live") {
        const uuid =
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        const tenantUsesUuids = Object.keys(liveProducts).some((id) =>
          uuid.test(id),
        );
        if (tenantUsesUuids && lines.some((line) => !uuid.test(line.productId))) {
          setLines((current) => current.filter((line) => uuid.test(line.productId)));
          toast(
            t("في أصناف في السلة مش تبع منيو المطعم الحالي، احذفها واختار من المنيو."),
            "error",
          );
          return null;
        }
        const payload: PlaceOrderRequest = {
          // Delivery orders let the server pick the branch from the address // pin
          branchId: fulfilment === "pickup" ? (branch?.id ?? null) : null,
          fulfilmentType: fulfilment === "pickup" ? "Pickup" : "Delivery",
          address: fulfilment === "pickup" ? t(branch?.name ?? "") : deliveryAddress,
          latitude: fulfilment === "delivery" ? (address?.lat ?? null) : null,
          longitude: fulfilment === "delivery" ? (address?.lng ?? null) : null,
          // The address book's own labels travel with the order so the receipt
          // and the restaurant's sheet name the drop-off as the customer saved it
          addressLabel: fulfilment === "delivery" ? (address?.title ?? null) : null,
          placeType: fulfilment === "delivery" ? (address?.placeType ?? null) : null,
          recipientName: customer.fullName.trim() ? customer.fullName.trim() : null,
          contactPhone: customer.phoneNumber.trim() ? customer.phoneNumber.trim() : null,
          items: lines.map((line) => ({
            menuItemId: line.productId,
            itemSizeId:
              products[line.productId]?.sizes?.find(
                (size) => size.label === line.size,
              )?.id ?? null,
            quantity: line.qty,
            addOnIds: line.addOnIds ?? [],
          })),
          // Offers the server already priced into the quote are part of the order
          offers: (checkoutQuote?.appliedOffers ?? []).map((offer) => ({
            offerId: offer.offerId,
            quantity: offer.quantity,
          })),
          customerNotes: orderNote?.trim() ? orderNote.trim() : null,
          paymentMethod: paymentMethodFor(paymentMethod),
          couponCode: coupon ?? null,
          ...(loyaltyEnabled && rewardRedemptionId ? { rewardRedemptionId } : {}),
        };
        const fingerprint = JSON.stringify(payload);
        if (orderAttempt.current?.fingerprint !== fingerprint) {
          orderAttempt.current = { fingerprint, key: idempotencyKey() };
        }
        placingOrder.current = true;
        let placed: PlaceOrderResponse | null = null;
        try {
          placed = await orderApi.place(payload, authFetch, orderAttempt.current.key);
          const reference = placed?.orderId || placed?.orderNumber || "";
          serverId = reference ? canonicalOrderRef(reference) : null;
          placedOrder = placed;
          orderAttempt.current = null;
        } catch (error) {
          // The profile gate is not a refusal of this order: the customer can
          // finish their profile and replay the same attempt with the same key
          if (error instanceof TenantApiError && error.status === 403) {
            toast(t("لازم تكمّل بيانات حسابك الأول عشان نأكد الطلب"), "info");
            throw new ProfileIncompleteError();
          }
          // A rejected order must not empty the cart or pretend it was placed
          // A definite 4xx refusal created no order, so the next try is a new attempt
          if (error instanceof TenantApiError && error.status >= 400 && error.status < 500) {
            orderAttempt.current = null;
          }
          toast(t(placeOrderErrorMessage(error)), "error");
          return null;
        } finally {
          placingOrder.current = false;
        }
        // InstaPay/wallet orders need the receipt on the server
        if (serverId && proof) {
          try {
            await uploadPaymentProof(
              authFetch,
              serverId,
              proof,
              proof.name || "receipt.jpg",
              proof.type || "image/jpeg",
            );
          } catch {
            proofFailed = true;
            toast(
              t("الطلب اتبعت، بس إثبات الدفع مترفعش — ابعته من صفحة طلباتك"),
              "error",
            );
          }
        }
      }

      const formattedDate = new Intl.DateTimeFormat(
        lang === "ar" ? "ar-EG" : "en-GB",
        {
          day: "numeric",
          month: "long",
          year: "numeric",
          hour: "numeric",
          minute: "2-digit",
        },
      ).format(new Date(now));

      const order: Order = {
        id: serverId ?? String(latestId + 1),
        status: "preparing",
        title: items[0].name,
        date: lang === "ar" ? `اليوم، ${formattedDate}` : formattedDate,
        description: items
          .map((item) => `${item.qty} ${item.name}`)
          .join(" + "),
        total: placedOrder ? placedOrder.total : checkoutTotals.total,
        image: products[items[0].productId]?.image ?? "/images/burger.webp",
        eta: etaLabel(placedOrder?.estimatedArrival ?? null, fulfilment, lang),
        items,
        paymentMethod,
        ...(serverId && proof ? { paymentStatus: proofFailed ? 1 : 2 } : {}),
        fulfilment,
        branchId: fulfilment === "pickup" ? branch.id : undefined,
        address: fulfilment === "pickup" ? t(branch.name) : deliveryAddress,
        createdAt: now,
        // What the server said about this order, kept for the screens that follow
        ...(placedOrder?.status ? { apiStatus: placedOrder.status } : {}),
        ...(placedOrder?.displayOrderNumber
          ? { displayNumber: placedOrder.displayOrderNumber }
          : {}),
        ...(placedOrder?.payment
          ? { requiresPaymentProof: Boolean(placedOrder.payment.requiresVerificationProof) }
          : {}),
        ...(placedOrder?.payment?.paymentExpiresAtUtc
          ? { paymentExpiresAtUtc: placedOrder.payment.paymentExpiresAtUtc }
          : {}),
      };

      setOrders((current) => [order, ...current]);
      return order;
    },
    [
      addresses,
      authFetch,
      checkoutQuote,
      checkoutTotals,
      coupon,
      couponDiscount,
      loyaltyEnabled,
      rewardRedemptionId,
      currentDeliveryFee,
      customer,
      orderNote,
      fulfilment,
      lang,
      lines,
      liveProducts,
      orders,
      products,
      selectedAddressId,
      selectedBranchId,
      setLines,
      setOrders,
      storeBranches,
      subtotal,
      t,
      toast,
    ],
  );

  const submitOrderProof = useCallback(
    async (
      order: Pick<Order, "id" | "orderId">,
      file: File,
      retryReason?: string,
      onProgress?: (percent: number) => void,
    ): Promise<boolean> => {
      if (!customer || authTransport() !== "live") return false;
      try {
        await uploadPaymentProof(
          authFetch,
          order.id,
          file,
          file.name || "receipt.jpg",
          file.type || "image/jpeg",
          {
            ...(order.orderId ? { orderId: order.orderId } : {}),
            ...(retryReason ? { retryReason } : {}),
            ...(onProgress ? { onProgress } : {}),
          },
        );
        setOrders((current) =>
          current.map((entry) =>
            entry.id === order.id || (order.orderId && entry.orderId === order.orderId)
              ? { ...entry, paymentStatus: 2 }
              : entry,
          ),
        );
        toast(t("تم رفع إثبات الدفع بنجاح"), "info");
        return true;
      } catch (error) {
        toast(t(proofErrorMessage(error)), "error");
        return false;
      }
    },
    [authFetch, customer, setOrders, t, toast],
  );

  const value = useMemo<AppContextValue>(
    () => ({
      lines,
      count,
      subtotal,
      productById,
      addItem,
      quickAdd,
      changeQty,
      removeLine,
      clearCart,
      coupon,
      couponDiscount,
      applyCoupon,
      clearCoupon,
      loyaltyEnabled,
      loyaltyDashboard,
      loyaltyDashboardFailed,
      refreshLoyalty,
      rewardRedemptionId,
      setRewardRedemptionId,
      orderNote,
      setOrderNote,
      profile,
      updateProfile,
      completeProfile,
      favorites,
      isFavorite,
      toggleFavorite,
      points,
      loggedIn,
      ready,
      customer,
      sessionStatus,
      authFetch,
      getAccessToken,
      branding,
      branches: storeBranches,
      loginPromptOpen,
      loginPromptNext,
      openLoginPrompt,
      closeLoginPrompt,
      login,
      logout,
      adoptLocalAccount,
      addresses,
      addAddress,
      removeAddress,
      selectedAddressId,
      selectAddress,
      selectedBranchId,
      selectBranch,
      deliveryDetails,
      updateDeliveryDetails,
      orders,
      orderHistory,
      loadMoreOrders,
      placeOrder,
      submitOrderProof,
      fulfilment,
      setFulfilment,
      deliveryFee: currentDeliveryFee,
      checkoutQuote,
      quoteLoading,
      checkoutTotals,
      toast,
      lang,
      dir,
      setLang,
      t,
    }),
    [
      lines,
      count,
      subtotal,
      productById,
      addItem,
      quickAdd,
      changeQty,
      removeLine,
      clearCart,
      coupon,
      couponDiscount,
      applyCoupon,
      clearCoupon,
      loyaltyEnabled,
      rewardRedemptionId,
      setRewardRedemptionId,
      orderNote,
      setOrderNote,
      profile,
      updateProfile,
      completeProfile,
      favorites,
      isFavorite,
      toggleFavorite,
      points,
      loggedIn,
      ready,
      customer,
      sessionStatus,
      authFetch,
      getAccessToken,
      branding,
      storeBranches,
      loginPromptOpen,
      loginPromptNext,
      openLoginPrompt,
      closeLoginPrompt,
      login,
      logout,
      adoptLocalAccount,
      addresses,
      addAddress,
      removeAddress,
      selectedAddressId,
      selectAddress,
      selectedBranchId,
      selectBranch,
      deliveryDetails,
      updateDeliveryDetails,
      orders,
      orderHistory,
      loadMoreOrders,
      placeOrder,
      submitOrderProof,
      fulfilment,
      currentDeliveryFee,
      checkoutQuote,
      quoteLoading,
      checkoutTotals,
      toast,
      lang,
      dir,
      setLang,
      t,
    ],
  );

  return (
    <AppContext.Provider value={value}>
      <div aria-hidden={!ready} inert={!ready}>
        {children}
      </div>
      {!ready ? (
        <div className="fixed inset-0 z-[200] grid min-h-[100dvh] w-full place-items-center bg-cream-50">
          <LoadingIndicator className="size-16" />
        </div>
      ) : null}
      {toastState ? (
        <div
          className={`pointer-events-none fixed inset-x-0 z-[90] flex justify-center px-4 ${
            // Keep the toast above the pinned cart bar instead of behind it.
            count > 0
              ? "bottom-[calc(9.5rem+env(safe-area-inset-bottom))] lg:bottom-28"
              : "bottom-24 lg:bottom-8"
          }`}
        >
          <div
            key={toastState.id}
            className="animate-toast-in pointer-events-auto flex items-center gap-3 rounded-full bg-ink px-5 py-3 text-sm font-semibold text-white shadow-[0_20px_50px_-20px_rgba(0,0,0,0.6)]"
          >
            <span
              className={`grid size-7 place-items-center rounded-full text-white ${
                toastState.kind === "error" ? "bg-red-600" : "bg-brand"
              }`}
            >
              {toastState.kind === "cart" ? (
                <ShoppingCart className="size-4" />
              ) : toastState.kind === "error" ? (
                <AlertTriangle className="size-4" />
              ) : (
                <Check className="size-4" />
              )}
            </span>
            <span>{toastState.message}</span>
            {toastState.kind === "cart" ? (
              <Link
                href="/cart"
                className="whitespace-nowrap text-brand-soft underline decoration-brand/60 underline-offset-4"
              >
                {t("عرض السلة")}
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}
    </AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) throw new Error("useApp must be used within AppProvider");
  return context;
}

// Context-optional read for chrome that can legitimately render outside the provider
export function useOptionalApp() {
  return useContext(AppContext);
}
