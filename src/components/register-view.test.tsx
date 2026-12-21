import { StrictMode } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RegisterView } from "@/components/register-view";

const ctx: Record<string, unknown> = {};
const push = vi.fn();
const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace }) }));
vi.mock("@/components/providers", async (original) => ({
  ...(await original<typeof import("@/components/providers")>()),
  useApp: () => ctx,
}));

const me = (data: Record<string, unknown>) =>
  new Response(JSON.stringify({ statusCode: 200, isSuccess: true, data, errors: null }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

const profileOk = () =>
  new Response(JSON.stringify({ statusCode: 200, isSuccess: true, data: { profile: {} }, errors: null }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

function context(over: Record<string, unknown> = {}) {
  Object.assign(ctx, {
    t: (text: string) => text,
    lang: "ar",
    ready: true,
    sessionStatus: "active",
    toast: vi.fn(),
    completeProfile: vi.fn(async () => {}),
    authFetch: vi.fn(async (path: string) => {
      if (path.endsWith("/account/me")) return me({ firstName: null, lastName: null, email: null, profileCompleted: false });
      if (path.endsWith("/account/profile")) return profileOk();
      return me({});
    }),
    ...over,
  });
}

beforeEach(() => {
  push.mockClear();
  replace.mockClear();
  context();
});

describe("RegisterView, the step the OTP login hands a new number to", () => {
  it("collects first and last name, and sends the customer to the address step", async () => {
    const user = userEvent.setup();
    const { authFetch } = ctx as { authFetch: ReturnType<typeof vi.fn> };
    render(<RegisterView next="/profile" />);

    await user.type(await screen.findByLabelText("الاسم الأول"), "Omar");
    await user.type(screen.getByLabelText("اسم العائلة"), "Salem");
    await user.click(screen.getByRole("button", { name: "كمّل بياناتك واختار عنوانك" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/addresses/new?next=%2F"));
    // The name goes through the app's one profile write, which is what makes the
    // account screen show it
    const { completeProfile } = ctx as { completeProfile: ReturnType<typeof vi.fn> };
    expect(completeProfile).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Omar Salem" }),
    );
  });

  it("refuses to save without a name", async () => {
    const user = userEvent.setup();
    render(<RegisterView />);
    await user.click(await screen.findByRole("button", { name: "كمّل بياناتك واختار عنوانك" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("اكتب اسمك الأول واسم العائلة");
    expect(push).not.toHaveBeenCalled();
  });

  it("resumes a half-finished registration instead of restarting it", async () => {
    context({
      authFetch: vi.fn(async (path: string) =>
        path.endsWith("/account/me")
          ? me({ firstName: "Omar", lastName: "", email: "o@example.com", profileCompleted: false })
          : profileOk(),
      ),
    });
    render(<RegisterView />);
    expect(await screen.findByLabelText("الاسم الأول")).toHaveValue("Omar");
    expect(screen.getByLabelText(/البريد الإلكتروني/)).toHaveValue("o@example.com");
  });

  it("still shows the form after React remounts the effect in development", async () => {
    context();
    // StrictMode runs the effect, cleans it up and runs it again: the screen must
    // not be left on its loading state by the cancelled first pass
    render(
      <StrictMode>
        <RegisterView />
      </StrictMode>,
    );
    expect(await screen.findByLabelText("الاسم الأول")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "كمّل بياناتك واختار عنوانك" })).toBeInTheDocument();
  });

  it("sends a finished profile straight on to the next screen", async () => {
    context({
      authFetch: vi.fn(async () => me({ firstName: "Omar", lastName: "Salem", profileCompleted: true })),
    });
    render(<RegisterView next="/orders" />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/orders"));
  });

  it("sends a signed-out visitor back through sign-in", async () => {
    context({ sessionStatus: "signed-out" });
    render(<RegisterView />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login?next=%2Fregister"));
  });
});
