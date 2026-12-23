// Real-time delivery for the Customer Notification Center: one SignalR hub
// connection per signed-in session. The server auto-joins the personal and
// broadcast groups, so the client only listens - it never invokes hub methods.
// On reconnect the guide's catch-up runs: fetch the feed delta since the
// newest item plus a fresh unread count.

import {
  HubConnectionBuilder,
  LogLevel,
  type HubConnection,
} from "@microsoft/signalr";
import { apiBaseUrl } from "@/lib/api";
import type { CustomerNotificationItem } from "@/lib/tenant-notifications";

export const CUSTOMER_NOTIFICATIONS_HUB_PATH = "/hubs/customer-notifications";
export const CUSTOMER_NOTIFICATION_EVENT = "CustomerNotificationReceived";
// A status change on one of this customer's orders
export const CUSTOMER_ORDER_UPDATED_EVENT = "CustomerOrderUpdated";

export type CustomerNotificationHubOptions = {
  /** Fresh customer JWT per (re)connect; the hub's CustomerOnly policy needs it. */
  getAccessToken: () => Promise<string | null>;
  onItem: (item: CustomerNotificationItem) => void;
  /** A status or payment change on one of this customer's orders. */
  onOrderUpdated?: (payload: unknown) => void;
  /** Called after a reconnect so the feed can catch up on missed events. */
  onReconnected: () => void | Promise<void>;
};

/**
 * Builds and starts the hub connection. Caller owns the returned connection's
 * lifetime: stop() it on logout or when the session ends.
 */
export function startCustomerNotificationHub(
  options: CustomerNotificationHubOptions,
): HubConnection {
  const connection = new HubConnectionBuilder()
    .withUrl(`${apiBaseUrl()}${CUSTOMER_NOTIFICATIONS_HUB_PATH}`, {
      accessTokenFactory: async () => (await options.getAccessToken()) ?? "",
    })
    .withAutomaticReconnect([0, 2000, 5000, 10000, 30000])
    .configureLogging(LogLevel.Warning)
    .build();

  connection.on(CUSTOMER_NOTIFICATION_EVENT, (item: CustomerNotificationItem) => {
    options.onItem(item);
  });

  if (options.onOrderUpdated) {
    connection.on(CUSTOMER_ORDER_UPDATED_EVENT, (payload: unknown) => {
      options.onOrderUpdated?.(payload);
    });
  }

  connection.onreconnected(() => {
    void options.onReconnected();
  });

  void connection.start().catch(() => {
    // withAutomaticReconnect keeps trying; the next feed reload covers the gap
  });

  return connection;
}
