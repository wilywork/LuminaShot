import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { initializeLanguage, locale, resolveLanguage, setLanguage, t } from "../src/i18n";
import { english } from "../src/i18n/en";
import { nativeMessage } from "../src/i18n/native";

const browser = new Window();
const globals = { window: browser, document: browser.document, navigator: browser.navigator };
const originals = Object.getOwnPropertyDescriptors(globalThis);
for (const [key, value] of Object.entries(globals)) {
  Object.defineProperty(globalThis, key, { value, configurable: true });
}
afterAll(async () => {
  await browser.happyDOM.close();
  for (const key of Object.keys(globals)) {
    if (originals[key]) Object.defineProperty(globalThis, key, originals[key]);
    else Reflect.deleteProperty(globalThis, key);
  }
});

test("Portuguese locales use pt-BR and other languages fall back to English", () => {
  for (const id of ["pt", "pt-BR", "pt-PT", "pt_BR.UTF-8"]) expect(resolveLanguage(id)).toBe("pt-BR");
  for (const id of ["de-DE", "en-GB", "es", null]) expect(resolveLanguage(id)).toBe("en");
});

test("language follows the OS, respects a saved override and refreshes across windows", async () => {
  const storage = browser.localStorage;
  storage.setItem("luminashot.language", "en");
  initializeLanguage(async () => "pt-PT");
  await Bun.sleep(0);
  expect(t("Configurações")).toBe("Settings");
  expect(document.documentElement.lang).toBe("en");
  expect(nativeMessage("Falha ao iniciar a gravação: E42")).toBe("Could not start recording: E42");
  setLanguage("system");
  expect(locale()).toBe("pt-BR");
  expect(t("Configurações")).toBe("Configurações");
  setLanguage("en");
  expect(storage.getItem("luminashot.language")).toBe("en");
  expect(t("Imagem salva em {0}.", "a{1}.png")).toBe("Image saved to a{1}.png.");
  storage.setItem("luminashot.language", "pt-BR");
  browser.dispatchEvent(new browser.StorageEvent("storage", { key: "luminashot.language" }));
  expect(locale()).toBe("pt-BR");
});

test("translations preserve all substitutions", () => {
  const params = (s: string) => (s.match(/\{\d+\}/g) ?? []).sort();
  for (const [source, translation] of Object.entries(english)) {
    expect(params(translation)).toEqual(params(source));
  }
});
