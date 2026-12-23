import { describe, expect, it } from "vitest";

import {
  isModelPickerOpen,
  registerModelPickerContent,
  subscribeToModelPickerVisibility,
} from "./modelPickerVisibility";

describe("model picker visibility", () => {
  it("is open while any picker is mounted and tells listeners only when that changes", () => {
    let calls = 0;
    const unsubscribe = subscribeToModelPickerVisibility(() => {
      calls += 1;
    });

    expect(isModelPickerOpen()).toBe(false);
    const first = registerModelPickerContent();
    expect(isModelPickerOpen()).toBe(true);
    expect(calls).toBe(1);

    const second = registerModelPickerContent();
    expect(calls).toBe(1);
    first();
    expect(isModelPickerOpen()).toBe(true);
    expect(calls).toBe(1);

    second();
    expect(isModelPickerOpen()).toBe(false);
    expect(calls).toBe(2);

    unsubscribe();
    registerModelPickerContent()();
    expect(calls).toBe(2);
  });
});
