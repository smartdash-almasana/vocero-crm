import { expect, it } from "vitest";
import { createContactRequestGate } from "@/lib/contact-request-gate";

it("rejects a late response for previous filters as soon as the selection changes", () => {
  const gate = createContactRequestGate();
  const first = gate.start();
  expect(first()).toBe(true);
  gate.invalidate();
  expect(first()).toBe(false);
  const second = gate.start();
  const third = gate.start();
  expect(second()).toBe(false);
  expect(third()).toBe(true);
});
