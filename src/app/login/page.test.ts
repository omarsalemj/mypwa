import { describe, expect, it } from "vitest";
import { DEFAULT_AUTH_REDIRECT } from "@/lib/routes";
import { loginViewParams } from "@/app/login/page";

// The login screen is the only place ?next is read
describe("login page query string", () => {
  it("keeps an in-app destination", () => {
    expect(loginViewParams({ next: "/checkout/payment?method=cash" })).toEqual({
      next: "/checkout/payment?method=cash",
    });
  });

  it.each(["//evil.example", "https://evil.example", "/\\evil.example", "javascript:alert(1)"])(
    "refuses the post-login destination %s",
    (next) => {
      expect(loginViewParams({ next }).next).toBe(DEFAULT_AUTH_REDIRECT);
    },
  );

  it("refuses a protocol-relative host dressed up as a path", () => {
    // Browsers drop the tab, leaving //evil.example
    expect(loginViewParams({ next: "/\t/evil.example" }).next).toBe(DEFAULT_AUTH_REDIRECT);
  });

  it("falls back when nothing was asked for", () => {
    expect(loginViewParams({}).next).toBe(DEFAULT_AUTH_REDIRECT);
  });

  it("carries no registration mode: the tenant's nextStep picks that screen", () => {
    // A new number is routed by the verify response, not by the query string
    expect(loginViewParams({ next: "/cart" })).toEqual({ next: "/cart" });
  });
});
