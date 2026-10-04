import { expect, it } from "vitest";
import { DEFAULT_SETTINGS, useSettings } from "../settingsStore";

it("reset keeps knowing that a key is saved, since the keychain still holds it", () => {
  useSettings.getState().set({ theme: "ember" });
  useSettings.getState().patch("suggestions", { enabled: true, keySaved: true, dailyCap: 5 });
  useSettings.getState().reset();
  const { theme, suggestions } = useSettings.getState();
  expect(theme).toBe(DEFAULT_SETTINGS.theme);
  expect(suggestions).toEqual({ ...DEFAULT_SETTINGS.suggestions, keySaved: true });
});
