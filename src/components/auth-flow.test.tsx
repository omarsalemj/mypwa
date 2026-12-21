import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SiteChrome } from "@/components/site-chrome";
import { LoginView } from "@/components/login-view";
import { seedProfile, useApp } from "@/components/providers";
import { useCustomerSession } from "@/hooks/use-customer-session";
import { MOCK_TEST_PHONES, authMock } from "@/lib/auth-mock";
import { rememberLocalCustomer } from "@/lib/local-customers";
import { orders as seedOrders, seedCart, seedFavorites } from "@/lib/data";
import { localAccount, rememberLocalAccount } from "@/lib/local-accounts";
import { localCustomer } from "@/lib/local-customers";
import { loginHref } from "@/lib/routes";
import { storageKeys } from "@/lib/storage";
import { renderApp } from "@/test/render";

// The whole customer journey with nothing stubbed but the network

const nav = vi.hoisted(() => ({
  pathname: "/login",
  replace: vi.fn(),
  push: vi.fn(),
  setPath: null as null | ((path: string) => void),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({
    replace: (path: string) => {
      nav.replace(path);
      nav.setPath?.(path);
    },
    push: (path: string) => {
      nav.push(path);
      nav.setPath?.(path);
    },
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string | { pathname?: string };
    children: React.ReactNode;
  }) => (
    <a
      href={typeof href === "string" ? href : String(href.pathname ?? "")}
      {...props}
    >
      {children}
    </a>
  ),
}));

type Call = {
  url: string;
  method: string;
  headers: Headers;
  body: string | null;
};

const PHONE = MOCK_TEST_PHONES.returning;
const NAME = "مينا جويدي";

// An authenticated call needs an answer; what is under test is how it was asked
function stubNetwork() {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      calls.push({
        url: String(input),
        method: init.method ?? "GET",
        headers: new Headers(init.headers ?? {}),
        body: typeof init.body === "string" ? init.body : null,
      });
      return new Response('{"orders":[]}', {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
  return calls;
}

function FlowProbe() {
  const { customer, status, loggedIn, logout, authFetch } =
    useCustomerSession();
  const { favorites, orders, points, toggleFavorite, placeOrder } = useApp();
  const [fetched, setFetched] = useState("idle");
  return (
    <div>
      <p>protected content</p>
      <p data-testid="session">
        {JSON.stringify({
          status,
          loggedIn,
          phone: customer?.phoneNumber ?? null,
          name: customer?.fullName ?? null,
        })}
      </p>
      <p data-testid="account">
        {JSON.stringify({
          favorites,
          orderIds: orders.map((order) => order.id),
          points,
        })}
      </p>
      <button
        type="button"
        onClick={() =>
          void authFetch("/api/v1/orders").then((response) =>
            setFetched(String(response.status)),
          )
        }
      >
        probe fetch
      </button>
      <button type="button" onClick={() => logout()}>
        probe logout
      </button>
      <button type="button" onClick={() => toggleFavorite("beef-burger")}>
        probe favorite
      </button>
      <button type="button" onClick={() => void placeOrder("cash")}>
        probe order
      </button>
      <p data-testid="fetched">{fetched}</p>
    </div>
  );
}

// The real chrome around the real screens
function Flow({ mode = "Registration" }: { mode?: "Login" | "Registration" }) {
  const [pathname, setPathname] = useState("/login");
  nav.pathname = pathname;
  useEffect(() => {
    nav.setPath = (path: string) => setPathname(path.split("?")[0] ?? "/login");
    return () => {
      nav.setPath = null;
    };
  }, []);
  return (
    <SiteChrome>
      {pathname === "/login" ? (
        <LoginView next="/profile" />
      ) : (
        <FlowProbe />
      )}
    </SiteChrome>
  );
}

// The code is read off the popup, then the popup is closed like a customer would
async function readCodeFromThePopup(): Promise<string> {
  const dialog = await screen.findByRole("dialog");
  const code = within(dialog).getByText(/^\d{6}$/).textContent ?? "";
  expect(code).toMatch(/^\d{6}$/);
  await userEvent.click(within(dialog).getByRole("button", { name: "إغلاق" }));
  return code;
}

// Types a code the way a phone does: one digit at a time, no submit click
async function typeCode(code: string): Promise<void> {
  const boxes = code.split("").map((_, index) => box(index + 1));
  await userEvent.click(boxes[0]!);
  await userEvent.keyboard(code);
}

function box(n: number): HTMLInputElement {
  return screen.getByRole("textbox", {
    name: `خانة الكود ${n}`,
  }) as HTMLInputElement;
}

function sessionLine(): {
  status: string;
  loggedIn: boolean;
  phone: string | null;
  name: string | null;
} {
  return JSON.parse(String(screen.getByTestId("session").textContent)) as {
    status: string;
    loggedIn: boolean;
    phone: string | null;
    name: string | null;
  };
}

const ordersCalls = (calls: Call[]) =>
  calls.filter((call) => call.url.includes("/api/v1/orders"));

// What the account screens read: the history and balance owned by this visit
function accountLine(): {
  favorites: string[];
  orderIds: string[];
  points: number;
} {
  return JSON.parse(String(screen.getByTestId("account").textContent)) as {
    favorites: string[];
    orderIds: string[];
    points: number;
  };
}

beforeEach(() => {
  authMock.reset();
  nav.pathname = "/login";
  nav.replace.mockClear();
  vi.stubEnv("NEXT_PUBLIC_AUTH_MOCK", "true");
  vi.stubEnv("NEXT_PUBLIC_TENANT_API_BASE_URL", "https://tenant-api.test");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the OTP login journey, in mock mode", () => {
  it("signs in, lands on the protected page, refreshes silently and logs out", async () => {
    const calls = stubNetwork();

    renderApp(<Flow />);

    // 1. Ask for a code as a new account, separators and all.
    await userEvent.type(
      screen.getByLabelText("رقم الموبايل"),
      PHONE.replace("+20", "0020 "),
    );
    await userEvent.click(screen.getByRole("button", { name: "إرسال" }));
    const code = await readCodeFromThePopup();

    // 2. Spend it. Six digits are the whole form.
    await typeCode(code);

    // 3. The session is live and the app moved on by itself.
    await waitFor(() =>
      expect(screen.getByText("protected content")).toBeInTheDocument(),
    );
    expect(nav.replace).toHaveBeenCalledWith("/profile");
    await waitFor(() => expect(sessionLine().loggedIn).toBe(true));
    expect(sessionLine().status).toBe("active");
    expect(sessionLine().phone).toBe(PHONE);

    // The account the backend already had, named by the backend
    const stored = JSON.parse(
      String(localStorage.getItem(storageKeys.session)),
    ) as Record<string, unknown>;
    expect(stored.fullName).toBe("Mock Returning Customer");
    expect(Object.keys(stored).sort()).toEqual([
      "customerId",
      "email",
      "fullName",
      "phoneNumber",
    ]);
    expect(JSON.stringify(stored)).not.toMatch(/token/i);

    // 4
    await userEvent.click(screen.getByRole("button", { name: "probe fetch" }));
    await waitFor(() => expect(ordersCalls(calls)).toHaveLength(1));
    expect(ordersCalls(calls)[0]?.headers.get("Authorization")).toMatch(
      /^Bearer /,
    );
    expect(ordersCalls(calls)[0]?.headers.has("X-Tenant-Id")).toBe(false);
    const firstToken = ordersCalls(calls)[0]?.headers.get("Authorization");

    // 5
    vi.setSystemTime(Date.now() + (3600 - 30) * 1000);
    const beforeRotation = authMock.peekCookie();
    await userEvent.click(screen.getByRole("button", { name: "probe fetch" }));
    await waitFor(() => expect(ordersCalls(calls)).toHaveLength(2));
    expect(ordersCalls(calls)[1]?.headers.get("Authorization")).toMatch(
      /^Bearer /,
    );
    expect(ordersCalls(calls)[1]?.headers.get("Authorization")).not.toBe(
      firstToken,
    );
    expect(authMock.peekCookie()).not.toBe(beforeRotation);
    // Rotation stayed the cookie's business: no page request carried a token
    expect(JSON.stringify(calls.map((call) => call.body))).not.toMatch(
      /refreshToken/,
    );

    // 6
    await userEvent.click(screen.getByRole("button", { name: "probe logout" }));
    await waitFor(() => expect(authMock.peekCookie()).toBeNull());
    // The guard, not the logout button, is what ends the visit
    await waitFor(() =>
      expect(screen.queryByText("protected content")).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(nav.replace).toHaveBeenCalledWith(loginHref("/profile")),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("رقم الموبايل")).toBeInTheDocument(),
    );
    // Storage is written empty rather than deleted
    expect(
      JSON.parse(String(localStorage.getItem(storageKeys.session))),
    ).toBeNull();
  }, 30_000);

  it("signs a returning customer in with a phone number alone", async () => {
    stubNetwork();
    // Seed the account the way a first order would have, through the API alone
    const seeded = await authMock.requestOtp({
      phoneNumber: PHONE,
      purpose: "Registration",
    });
    await authMock.verifyOtp({
      challengeId: seeded.challengeId,
      code: seeded.devOtpCode ?? "",
      fullName: NAME,
      purpose: "Registration",
    });

    renderApp(<Flow mode="Login" />);

    await userEvent.type(screen.getByLabelText("رقم الموبايل"), PHONE);
    await userEvent.click(screen.getByRole("button", { name: "إرسال" }));
    const code = await readCodeFromThePopup();
    await typeCode(code);

    await waitFor(() =>
      expect(screen.getByText("protected content")).toBeInTheDocument(),
    );
    expect(sessionLine().phone).toBe(PHONE);
    // The name on the account came back from the API, not from this screen
    expect(sessionLine().name).toBe("Mock Returning Customer");
    // The form is gone, so a spent challenge cannot be typed into again.
    expect(
      screen.queryByRole("textbox", { name: "خانة الكود 1" }),
    ).not.toBeInTheDocument();
  }, 30_000);

  it("keeps a phone with no account on the sign-in screen and says where registration is", async () => {
    stubNetwork();
    renderApp(<Flow />);

    await userEvent.type(
      screen.getByLabelText("رقم الموبايل"),
      MOCK_TEST_PHONES.unknown,
    );
    await userEvent.click(screen.getByRole("button", { name: "إرسال" }));
    const code = await readCodeFromThePopup();
    await typeCode(code);

    // Sign-in only: the screen says where registration lives and signs nobody in
    await waitFor(() =>
      expect(
        screen.getAllByRole("alert").map((element) => element.textContent),
      ).toContain("مفيش حساب بالموبيل ده، سجّل حساب جديد"),
    );
    expect(
      (screen.getByLabelText("رقم الموبايل") as HTMLInputElement).value,
    ).toBe(MOCK_TEST_PHONES.unknown);
    // The dead challenge is retired: the boxes go back to waiting for a new code
    await waitFor(() => expect(box(1)).toBeDisabled());
    expect(screen.getByRole("button", { name: "إرسال" })).toBeEnabled();
    expect(screen.queryByText("protected content")).not.toBeInTheDocument();
    expect(nav.replace).not.toHaveBeenCalledWith("/profile");
  }, 30_000);
});

// The registered name is the name the device answers with

/** What the account screen reads: the profile the provider persisted. */
function storedProfile(): {
  name: string;
  phone: string;
  email: string;
  avatar: string;
} {
  return JSON.parse(String(localStorage.getItem(storageKeys.profile))) as {
    name: string;
    phone: string;
    email: string;
    avatar: string;
  };
}

describe("the registered name outlives the visit, in mock mode", () => {
  it("answers the next login with the registered name after logout and a fresh load", async () => {
    stubNetwork();
    const firstVisit = renderApp(<Flow />);

    // 1. Register: the name typed here is the account the simulator creates.
    await userEvent.type(screen.getByLabelText("رقم الموبايل"), PHONE);
    await userEvent.click(screen.getByRole("button", { name: "إرسال" }));
    await typeCode(await readCodeFromThePopup());
    await waitFor(() =>
      expect(screen.getByText("protected content")).toBeInTheDocument(),
    );
    await waitFor(() => expect(sessionLine().name).toBe("Mock Returning Customer"));

    // 2. Logout hands the shared device back the neutral identity…
    await userEvent.click(screen.getByRole("button", { name: "probe logout" }));
    await waitFor(() =>
      expect(screen.queryByText("protected content")).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(storedProfile().name).toBe(seedProfile.name));

    // 3
    firstVisit.unmount();
    renderApp(<Flow mode="Login" />);
    await userEvent.type(screen.getByLabelText("رقم الموبايل"), PHONE);
    await userEvent.click(screen.getByRole("button", { name: "إرسال" }));
    await typeCode(await readCodeFromThePopup());

    // 4
    await waitFor(() =>
      expect(screen.getByText("protected content")).toBeInTheDocument(),
    );
    await waitFor(() => expect(sessionLine().name).toBe("Mock Returning Customer"));
    expect(sessionLine().phone).toBe(PHONE);
    await waitFor(() => expect(storedProfile().name).toBe("Mock Returning Customer"));
    expect(storedProfile().phone).toBe(PHONE);
  }, 30_000);
});

describe("the customer's own history outlives the visit, in mock mode", () => {
  it("answers the next login with the favorites and orders that phone saved", async () => {
    stubNetwork();
    // The customer has something in the basket to order: a fresh device starts empty
    localStorage.setItem(storageKeys.cart, JSON.stringify(seedCart));
    const firstVisit = renderApp(<Flow />);

    await userEvent.type(screen.getByLabelText("رقم الموبايل"), PHONE);
    await userEvent.click(screen.getByRole("button", { name: "إرسال" }));
    await typeCode(await readCodeFromThePopup());
    await waitFor(() =>
      expect(screen.getByText("protected content")).toBeInTheDocument(),
    );

    // A phone that saved nothing yet has no history: the seeded rows are another customer's
    await waitFor(() =>
      expect(accountLine()).toEqual({ favorites: [], orderIds: [], points: 0 }),
    );

    await userEvent.click(
      screen.getByRole("button", { name: "probe favorite" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "probe order" }));
    await waitFor(() =>
      expect(accountLine().favorites).toEqual(["beef-burger"]),
    );
    await waitFor(() => expect(accountLine().orderIds).toHaveLength(1));
    const savedIds = accountLine().orderIds;
    await waitFor(() =>
      expect(localAccount(PHONE)?.favorites).toEqual(["beef-burger"]),
    );
    expect(localAccount(PHONE)?.orders).toHaveLength(1);

    // Logout hands the shared device back the neutral view…
    await userEvent.click(screen.getByRole("button", { name: "probe logout" }));
    await waitFor(() =>
      expect(screen.queryByText("protected content")).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(
        JSON.parse(String(localStorage.getItem(storageKeys.favorites))),
      ).toEqual(seedFavorites),
    );
    expect(
      JSON.parse(String(localStorage.getItem(storageKeys.orders))),
    ).toHaveLength(seedOrders.length);
    expect(JSON.parse(String(localStorage.getItem(storageKeys.points)))).toBe(
      0,
    );
    // …without erasing the copy that belongs to the customer who just left.
    expect(localAccount(PHONE)?.favorites).toEqual(["beef-burger"]);
    expect(localAccount(PHONE)?.orders).toHaveLength(1);

    firstVisit.unmount();
    renderApp(<Flow mode="Login" />);
    await userEvent.type(screen.getByLabelText("رقم الموبايل"), PHONE);
    await userEvent.click(screen.getByRole("button", { name: "إرسال" }));
    await typeCode(await readCodeFromThePopup());
    await waitFor(() =>
      expect(screen.getByText("protected content")).toBeInTheDocument(),
    );

    // The number that verified owns the history: the same favorites, the same // order
    await waitFor(() =>
      expect(accountLine()).toEqual({
        favorites: ["beef-burger"],
        orderIds: savedIds,
        points: 0,
      }),
    );
    await waitFor(() => expect(sessionLine().name).toBe("Mock Returning Customer"));
    expect(sessionLine().phone).toBe(PHONE);
  }, 30_000);
});

describe("the registered name outlives the visit, in demo mode", () => {
  beforeEach(() => {
    // No simulator and no backend: the app is its own gateway
    vi.stubEnv("NEXT_PUBLIC_AUTH_MOCK", "false");
    vi.stubEnv("NEXT_PUBLIC_TENANT_API_BASE_URL", "");
    vi.stubEnv("TENANT_API_BASE_URL", "");
  });

  /** Registers a customer the way /register does: the local row, then sign-in. */
  async function register(phone: string, name: string) {
    rememberLocalCustomer(phone, name);
    await loginWithPhone(phone);
  }

  /** Signs in with a phone alone, the way the Login question asks it. */
  async function loginWithPhone(phone: string) {
    await userEvent.type(screen.getByLabelText("رقم الموبايل"), phone);
    await userEvent.click(screen.getByRole("button", { name: "إرسال" }));
    await typeCode(await readCodeFromThePopup());
    await waitFor(() =>
      expect(screen.getByText("protected content")).toBeInTheDocument(),
    );
  }

  it("answers the next login with the registered name after logout and a fresh load", async () => {
    const firstVisit = renderApp(<Flow />);
    await register("01012345678", NAME);
    await waitFor(() => expect(storedProfile().name).toBe(NAME));

    await userEvent.click(screen.getByRole("button", { name: "probe logout" }));
    await waitFor(() =>
      expect(screen.queryByText("protected content")).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(storedProfile().name).toBe(seedProfile.name));

    firstVisit.unmount();
    renderApp(<Flow mode="Login" />);
    await loginWithPhone("01012345678");

    // The demo has no session payload, so the profile is the account
    await waitFor(() => expect(sessionLine().loggedIn).toBe(true));
    await waitFor(() => expect(storedProfile().name).toBe(NAME));
    expect(storedProfile().phone).toBe("+201012345678");
    // The row that answered is still there for the load after this one.
    expect(localCustomer("+201012345678")?.fullName).toBe(NAME);
  }, 30_000);

  it("does not hand the previous customer's name or photo to a different phone", async () => {
    const firstVisit = renderApp(<Flow />);
    await register("01012345678", NAME);
    await waitFor(() => expect(storedProfile().name).toBe(NAME));
    // The customer uploads a photo: it lives on the profile.
    localStorage.setItem(
      storageKeys.profile,
      JSON.stringify({
        ...storedProfile(),
        avatar: "data:image/png;base64,AAAA",
      }),
    );
    // The session ends without the shared-device reset
    localStorage.setItem(storageKeys.auth, "false");

    firstVisit.unmount();
    renderApp(<Flow mode="Login" />);
    // A second person picks up the device and signs in with their own number
    await loginWithPhone("01198765432");

    await waitFor(() => expect(storedProfile().phone).toBe("+201198765432"));
    expect(storedProfile().name).toBe(seedProfile.name);
    expect(storedProfile().avatar).toBe("");
    // The first customer is untouched: their own next login still finds them
    expect(localCustomer("+201012345678")?.fullName).toBe(NAME);
  }, 30_000);

  it("keeps a name edited on the account when the same phone signs back in", async () => {
    const firstVisit = renderApp(<Flow mode="Login" />);
    // Signed in with no name typed: no registered row exists for this phone.
    await loginWithPhone("01012345678");
    expect(localCustomer("+201012345678")).toBeNull();
    await waitFor(() => expect(storedProfile().phone).toBe("+201012345678"));
    // Then the customer edits their name on the account screen
    localStorage.setItem(
      storageKeys.profile,
      JSON.stringify({ ...storedProfile(), name: "اسم معدل" }),
    );
    localStorage.setItem(storageKeys.auth, "false");

    firstVisit.unmount();
    renderApp(<Flow mode="Login" />);
    await loginWithPhone("01012345678");

    // Nothing registered overrides it, and the device profile already belongs // to this
    await waitFor(() => expect(storedProfile().name).toBe("اسم معدل"));
    expect(storedProfile().phone).toBe("+201012345678");
  }, 30_000);

  it("answers the next login with the favorites and orders this customer saved", async () => {
    // The customer has something in the basket to order: a fresh device starts empty
    localStorage.setItem(storageKeys.cart, JSON.stringify(seedCart));
    const firstVisit = renderApp(<Flow />);
    await register("01012345678", NAME);

    // A new account inherits nothing: the seeded history belongs to the demo
    await waitFor(() =>
      expect(accountLine()).toEqual({ favorites: [], orderIds: [], points: 0 }),
    );

    await userEvent.click(
      screen.getByRole("button", { name: "probe favorite" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "probe order" }));
    await waitFor(() =>
      expect(accountLine().favorites).toEqual(["beef-burger"]),
    );
    await waitFor(() => expect(accountLine().orderIds).toHaveLength(1));
    const savedIds = accountLine().orderIds;
    await waitFor(() =>
      expect(localAccount("+201012345678")?.favorites).toEqual(["beef-burger"]),
    );

    await userEvent.click(screen.getByRole("button", { name: "probe logout" }));
    await waitFor(() =>
      expect(screen.queryByText("protected content")).not.toBeInTheDocument(),
    );
    // The shared device shows the neutral catalogue view again…
    await waitFor(() =>
      expect(
        JSON.parse(String(localStorage.getItem(storageKeys.favorites))),
      ).toEqual(seedFavorites),
    );
    expect(
      JSON.parse(String(localStorage.getItem(storageKeys.orders))),
    ).toHaveLength(seedOrders.length);
    // …and the customer's own copy is still theirs.
    expect(localAccount("+201012345678")?.favorites).toEqual(["beef-burger"]);
    expect(localAccount("+201012345678")?.orders).toHaveLength(1);

    firstVisit.unmount();
    renderApp(<Flow mode="Login" />);
    await loginWithPhone("01012345678");

    await waitFor(() =>
      expect(accountLine()).toEqual({
        favorites: ["beef-burger"],
        orderIds: savedIds,
        points: 0,
      }),
    );
    await waitFor(() => expect(storedProfile().name).toBe(NAME));
  }, 30_000);

  it("restores a saved balance and gives a different phone none of it", async () => {
    // The slot is this mode's backend row
    rememberLocalAccount("+201012345678", {
      points: 240,
      favorites: ["beef-burger"],
      orders: [seedOrders[0]],
    });

    const firstVisit = renderApp(<Flow mode="Login" />);
    await loginWithPhone("01012345678");
    await waitFor(() =>
      expect(accountLine()).toEqual({
        favorites: ["beef-burger"],
        orderIds: [seedOrders[0].id],
        points: 240,
      }),
    );

    await userEvent.click(screen.getByRole("button", { name: "probe logout" }));
    await waitFor(() =>
      expect(screen.queryByText("protected content")).not.toBeInTheDocument(),
    );

    firstVisit.unmount();
    renderApp(<Flow mode="Login" />);
    // A second person picks up the device and signs in with their own number
    await loginWithPhone("01198765432");

    await waitFor(() =>
      expect(accountLine()).toEqual({ favorites: [], orderIds: [], points: 0 }),
    );
    // The first customer is untouched: their next login still finds their own
    expect(localAccount("+201012345678")).toEqual({
      points: 240,
      favorites: ["beef-burger"],
      orders: [seedOrders[0]],
    });
  }, 30_000);

  it("keeps writing into the same slot after a reload while signed in", async () => {
    const firstVisit = renderApp(<Flow />);
    await register("01012345678", NAME);
    await userEvent.click(
      screen.getByRole("button", { name: "probe favorite" }),
    );
    await waitFor(() =>
      expect(localAccount("+201012345678")?.favorites).toEqual(["beef-burger"]),
    );

    // A reload, not a logout: the flag and the ownership pointer both come back // from
    firstVisit.unmount();
    renderApp(<Flow mode="Login" />);
    await waitFor(() =>
      expect(screen.getByText("protected content")).toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(accountLine().favorites).toEqual(["beef-burger"]),
    );

    // The pointer survived, so this change still lands in the same slot rather // than
    await userEvent.click(
      screen.getByRole("button", { name: "probe favorite" }),
    );
    await waitFor(() =>
      expect(localAccount("+201012345678")?.favorites).toEqual([]),
    );
  }, 30_000);
});
