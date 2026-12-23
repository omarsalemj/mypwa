"use client";

// Session-scoped state for the Customer Notification Center: the feed cache,
// the header badge count, the SignalR connection, and the browser push
// subscription. Follows the guide's 5-step lifecycle:
//   1. session active -> refresh the push subscription (silent rebind when the
//      browser already granted permission, so a shared device switches owner)
//   2. boot -> fetch unread count + first feed page, connect the hub
//   3. hub events -> dedupe by notificationId, prepend, bump badge, toast
//   4. language switch -> re-upsert the subscription with the new language;
//      reconnect -> catch up via sinceUtc
//   5. logout -> providers.tsx deletes the push subscription before the token
//      is cleared (it owns the token, so it owns that ordering)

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
import type { HubConnection } from "@microsoft/signalr";
import { useApp } from "@/components/providers";
import { authTransport } from "@/lib/api";
import { startCustomerNotificationHub } from "@/lib/notifications-realtime";
import { emitOrderUpdate, parseOrderUpdate } from "@/lib/order-events";
import {
  notificationsApi,
  notificationText,
  type CustomerNotificationCategory,
  type CustomerNotificationItem,
} from "@/lib/tenant-notifications";
import {
  browserPushState,
  storedPushSubscriptionId,
  subscribeBrowserWebPush,
  type BrowserPushState,
} from "@/lib/web-push";

export type NotificationCategoryFilter =
  | "ALL"
  | CustomerNotificationCategory;

export type NotificationsContextValue = {
  /** True only when a live tenant session can actually call the API. */
  live: boolean;
  items: CustomerNotificationItem[];
  unreadCount: number;
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  error: boolean;
  category: NotificationCategoryFilter;
  setCategory: (category: NotificationCategoryFilter) => void;
  unreadOnly: boolean;
  setUnreadOnly: (value: boolean) => void;
  reload: () => void;
  loadMore: () => void;
  markRead: (notificationId: string) => Promise<void>;
  markAllRead: () => Promise<void>;
  pushState: BrowserPushState;
  /** User-gesture entry point for the browser permission prompt. */
  enablePush: () => Promise<void>;
};

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

const PAGE_SIZE = 20;

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { authFetch, customer, sessionStatus, lang, toast, t, getAccessToken } =
    useApp();
  const live =
    authTransport() === "live" && sessionStatus === "active" && customer !== null;

  const [items, setItems] = useState<CustomerNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState(false);
  const [category, setCategory] = useState<NotificationCategoryFilter>("ALL");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [pushState, setPushState] = useState<BrowserPushState>("unsupported");

  const nextCursor = useRef<string | null>(null);
  const hubRef = useRef<HubConnection | null>(null);
  // Every in-flight callback reads the newest values through this ref, so the
  // hub connection never has to be rebuilt for a filter or language change
  const stateRef = useRef({ items, unreadCount, lang, category, unreadOnly });
  stateRef.current = { items, unreadCount, lang, category, unreadOnly };

  const loadFirstPage = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const feed = await notificationsApi.feed(authFetch, {
        pageSize: PAGE_SIZE,
        category: stateRef.current.category,
        unreadOnly: stateRef.current.unreadOnly || undefined,
      });
      nextCursor.current = feed.nextCursor;
      setItems(feed.items ?? []);
      setUnreadCount(feed.unreadCount);
      setHasMore(Boolean(feed.hasMore && feed.nextCursor));
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  const refreshUnreadCount = useCallback(async () => {
    try {
      const result = await notificationsApi.unreadCount(authFetch);
      setUnreadCount(result.unreadCount);
    } catch {
      // The badge keeps its last value; the feed reload surfaces real failures
    }
  }, [authFetch]);

  const onHubItem = useCallback(
    (item: CustomerNotificationItem) => {
      const current = stateRef.current;
      if (!item?.notificationId) return;
      if (current.items.some((existing) => existing.notificationId === item.notificationId))
        return;
      const matchesFilter =
        (current.category === "ALL" || item.category === current.category) &&
        (!current.unreadOnly || !item.isRead);
      if (matchesFilter) setItems((list) => [item, ...list]);
      if (!item.isRead) setUnreadCount((count) => count + 1);
      const text = notificationText(item, current.lang);
      toast(text.title || text.body || t("وصلك إشعار جديد"), "info");
    },
    [t, toast],
  );

  const catchUp = useCallback(async () => {
    const latest = stateRef.current.items[0]?.createdAtUtc ?? null;
    try {
      const feed = await notificationsApi.feed(authFetch, {
        pageSize: PAGE_SIZE,
        category: stateRef.current.category,
        unreadOnly: stateRef.current.unreadOnly || undefined,
        sinceUtc: latest,
      });
      const fresh = (feed.items ?? []).filter(
        (item) =>
          !stateRef.current.items.some(
            (existing) => existing.notificationId === item.notificationId,
          ),
      );
      if (fresh.length) setItems((list) => [...fresh, ...list]);
      setUnreadCount(feed.unreadCount);
    } catch {
      // The next manual reload retries
    }
  }, [authFetch]);

  // Steps 1+2: session became active -> feed, badge, hub, push rebind
  useEffect(() => {
    setPushState(browserPushState());
    if (!live) {
      setItems([]);
      setUnreadCount(0);
      setHasMore(false);
      nextCursor.current = null;
      return;
    }

    void loadFirstPage();
    void refreshUnreadCount();

    const hub = startCustomerNotificationHub({
      getAccessToken,
      onItem: onHubItem,
      // A pushed status change goes straight to whoever is showing that order;
      // the bus drops a repeat of an event it already applied
      onOrderUpdated: (payload) => {
        const event = parseOrderUpdate(payload);
        if (event) emitOrderUpdate(event);
      },
      onReconnected: () => Promise.all([catchUp(), refreshUnreadCount()]).then(() => undefined),
    });
    hubRef.current = hub;

    // A backgrounded tab misses pushes; coming back to it catches the feed up
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void catchUp();
        void refreshUnreadCount();
      }
    };
    document.addEventListener("visibilitychange", onVisible);

    // Silent path only: permission was granted earlier, so (re)upserting binds
    // this device to the signed-in customer and the current language. The
    // permission prompt itself only ever comes from enablePush (a gesture).
    if (
      typeof window !== "undefined" &&
      "Notification" in window &&
      Notification.permission === "granted"
    ) {
      void subscribeBrowserWebPush(authFetch, lang).catch(() => undefined);
    } else if (storedPushSubscriptionId()) {
      // Permission was revoked at the OS level: the stored id is stale
      void notificationsApi
        .deletePushSubscription(authFetch, storedPushSubscriptionId() as string)
        .catch(() => undefined);
    }

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      hubRef.current = null;
      void hub.stop().catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, authFetch, getAccessToken, lang]);

  // Filter changes reload the first page under an active session
  useEffect(() => {
    if (live) void loadFirstPage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, unreadOnly]);

  const loadMore = useCallback(() => {
    const cursor = nextCursor.current;
    if (!live || !cursor || loadingMore) return;
    setLoadingMore(true);
    notificationsApi
      .feed(authFetch, {
        cursor,
        pageSize: PAGE_SIZE,
        category: stateRef.current.category,
        unreadOnly: stateRef.current.unreadOnly || undefined,
      })
      .then((feed) => {
        nextCursor.current = feed.nextCursor;
        setHasMore(Boolean(feed.hasMore && feed.nextCursor));
        setItems((list) => {
          const known = new Set(list.map((item) => item.notificationId));
          return [...list, ...(feed.items ?? []).filter((item) => !known.has(item.notificationId))];
        });
      })
      .catch(() => setError(true))
      .finally(() => setLoadingMore(false));
  }, [live, authFetch, loadingMore]);

  const markRead = useCallback(
    async (notificationId: string) => {
      const target = stateRef.current.items.find(
        (item) => item.notificationId === notificationId,
      );
      if (!target || target.isRead) return;
      setItems((list) =>
        list.map((item) =>
          item.notificationId === notificationId
            ? { ...item, isRead: true, readAtUtc: new Date().toISOString() }
            : item,
        ),
      );
      setUnreadCount((count) => Math.max(0, count - 1));
      try {
        await notificationsApi.markRead(authFetch, notificationId);
      } catch {
        setItems((list) =>
          list.map((item) =>
            item.notificationId === notificationId
              ? { ...item, isRead: false, readAtUtc: null }
              : item,
          ),
        );
        setUnreadCount((count) => count + 1);
      }
    },
    [authFetch],
  );

  const markAllRead = useCallback(async () => {
    const snapshot = stateRef.current;
    setItems((list) =>
      list.map((item) => ({ ...item, isRead: true, readAtUtc: item.readAtUtc ?? new Date().toISOString() })),
    );
    setUnreadCount(0);
    try {
      await notificationsApi.markAllRead(authFetch);
    } catch {
      setItems(snapshot.items);
      setUnreadCount(snapshot.unreadCount);
      toast(t("حصل خطأ، حاول تاني"), "error");
    }
  }, [authFetch, t, toast]);

  const reload = useCallback(() => {
    if (!live) return;
    void loadFirstPage();
    void refreshUnreadCount();
  }, [live, loadFirstPage, refreshUnreadCount]);

  const enablePush = useCallback(async () => {
    try {
      const id = await subscribeBrowserWebPush(authFetch, lang);
      setPushState(browserPushState());
      if (id) toast(t("إشعارات المتصفح مفعّلة"), "info");
    } catch {
      setPushState(browserPushState());
      toast(t("حصل خطأ، حاول تاني"), "error");
    }
  }, [authFetch, lang, t, toast]);

  const value = useMemo<NotificationsContextValue>(
    () => ({
      live,
      items,
      unreadCount,
      loading,
      loadingMore,
      hasMore,
      error,
      category,
      setCategory,
      unreadOnly,
      setUnreadOnly,
      reload,
      loadMore,
      markRead,
      markAllRead,
      pushState,
      enablePush,
    }),
    [
      live,
      items,
      unreadCount,
      loading,
      loadingMore,
      hasMore,
      error,
      category,
      unreadOnly,
      reload,
      loadMore,
      markRead,
      markAllRead,
      pushState,
      enablePush,
    ],
  );

  return (
    <NotificationsContext.Provider value={value}>
      {children}
    </NotificationsContext.Provider>
  );
}

// Standalone renders (component tests wrap AppProvider only) get an inert,
// signed-out center instead of a crash; the app always mounts the provider.
const inertNotifications: NotificationsContextValue = {
  live: false,
  items: [],
  unreadCount: 0,
  loading: false,
  loadingMore: false,
  hasMore: false,
  error: false,
  category: "ALL",
  setCategory: () => undefined,
  unreadOnly: false,
  setUnreadOnly: () => undefined,
  reload: () => undefined,
  loadMore: () => undefined,
  markRead: async () => undefined,
  markAllRead: async () => undefined,
  pushState: "unsupported",
  enablePush: async () => undefined,
};

export function useNotifications(): NotificationsContextValue {
  return useContext(NotificationsContext) ?? inertNotifications;
}
