import React, { createContext, useContext, useEffect, useState } from "react";
import { translations, type Language, type Translations } from "./translations";

interface LanguageContextType {
  lang: Language;
  setLang: (lang: Language) => void;
  t: Translations;
}

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

function initialLanguage(): Language {
  try {
    const saved = localStorage.getItem("luminashot_lang");
    if (saved === "en" || saved === "pt") {
      return saved;
    }
  } catch {
    // The browser language is still available when storage is disabled.
  }
  return navigator.language.toLowerCase().startsWith("pt") ? "pt" : "en";
}

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLang] = useState(initialLanguage);
  const t = translations[lang];

  useEffect(() => {
    document.documentElement.lang = lang === "pt" ? "pt-BR" : "en";
    document.title = `LuminaShot — ${t.title} ${t.titleAccent}`;
    try {
      localStorage.setItem("luminashot_lang", lang);
    } catch {
      // Language switching still works for the current page.
    }
  }, [lang, t]);

  return (
    <LanguageContext.Provider value={{ lang, setLang, t }}>
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = (): LanguageContextType => {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error("useLanguage must be used within a LanguageProvider");
  }
  return context;
};
