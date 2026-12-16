import { Value } from "@sinclair/typebox/value";
import { describe, expect, it } from "bun:test";
import { pluginSettingsSchema } from "../src/types/plugin-input";
import { shouldRedactPrivate } from "../src/utils/embedding-content";

describe("redactPrivateRepoComments switch (issue #23)", () => {
  it("redacts private content when the switch is on", () => {
    expect(shouldRedactPrivate(true, true)).toBe(true);
  });

  it("keeps private content when the switch is off", () => {
    expect(shouldRedactPrivate(true, false)).toBe(false);
  });

  it("redacts by default when the switch is unset", () => {
    expect(shouldRedactPrivate(true, undefined)).toBe(true);
  });

  it("never redacts public content", () => {
    expect(shouldRedactPrivate(false, true)).toBe(false);
    expect(shouldRedactPrivate(false, false)).toBe(false);
    expect(shouldRedactPrivate(false, undefined)).toBe(false);
  });

  it("defaults the plugin setting to redacting", () => {
    const settings = Value.Default(pluginSettingsSchema, {}) as { redactPrivateRepoComments?: boolean };
    expect(settings.redactPrivateRepoComments).toBe(true);
  });
});
