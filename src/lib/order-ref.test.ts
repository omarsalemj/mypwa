import { describe, expect, it } from "vitest";
import { canonicalOrderRef, displayOrderRef, sameOrderRef } from "@/lib/order-ref";

describe("one order reference", () => {
  it("drops the printed marker and any percent-encoding", () => {
    expect(canonicalOrderRef("#ORD-20261221-0024")).toBe("ORD-20261221-0024");
    expect(canonicalOrderRef("%23ORD-20261221-0024")).toBe("ORD-20261221-0024");
    expect(canonicalOrderRef("ORD-20261221-0024")).toBe("ORD-20261221-0024");
    expect(canonicalOrderRef("  01a23e86-8683-78b2-8a55-5a12f81baaf2 ")).toBe(
      "01a23e86-8683-78b2-8a55-5a12f81baaf2",
    );
    expect(canonicalOrderRef("")).toBe("");
    expect(canonicalOrderRef(null)).toBe("");
  });

  it("builds the form the customer reads back from the canonical one", () => {
    expect(displayOrderRef("ORD-20261221-0024")).toBe("#ORD-20261221-0024");
    expect(displayOrderRef("#ORD-20261221-0024")).toBe("#ORD-20261221-0024");
    expect(displayOrderRef("%23ORD-20261221-0024")).toBe("#ORD-20261221-0024");
    expect(displayOrderRef("")).toBe("");
  });

  it("matches the two forms to each other, and never matches an empty reference", () => {
    expect(sameOrderRef("#ORD-20261221-0024", "ORD-20261221-0024")).toBe(true);
    expect(sameOrderRef("%23ORD-20261221-0024", "#ORD-20261221-0024")).toBe(true);
    expect(sameOrderRef("ORD-1", "ORD-2")).toBe(false);
    expect(sameOrderRef("", "")).toBe(false);
    expect(sameOrderRef(null, "ORD-1")).toBe(false);
  });
});
