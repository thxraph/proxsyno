import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from '../../api/client';

// Minimal, dependency-free i18n. Catalogs live in ./messages/<locale>/<domain>.ts
// (each a flat `export default { key: 'text' }`), glob-loaded and merged into a
// per-locale map keyed by `domain.key`. Adding a domain file needs NO change
// here — so translation work parallelises without touching shared files.
//
// Conventions for catalog authors:
//  - Keys are camelCase leaves under a domain filename, referenced as
//    `t('domain.key')` (e.g. messages/en/login.ts → `t('login.title')`).
//  - Interpolate with `{name}`: `t('files.selected', { count })` against
//    `'{count} selected'`.
//  - Pluralise with `_one` / `_other` sibling keys and a numeric `count` var:
//    `selected_one: '{count} item'`, `selected_other: '{count} items'`.
//  - English is the source of truth and the fallback; a missing key in another
//    locale falls back to en, then to the key string itself (so gaps are visible).

export const LOCALES = ['en', 'de', 'fr', 'es'] as const;
export type Locale = (typeof LOCALES)[number];
export const LOCALE_NAMES: Record<Locale, string> = {
  en: 'English',
  de: 'Deutsch',
  fr: 'Français',
  es: 'Español',
};

type Catalog = Record<string, string>;
type Vars = Record<string, string | number>;

// Eagerly bundle every message module and flatten to { 'domain.key': 'text' }.
const modules = import.meta.glob<{ default: Catalog }>('./messages/*/*.ts', { eager: true });
const catalogs: Record<string, Catalog> = { en: {}, de: {}, fr: {}, es: {} };
for (const [path, mod] of Object.entries(modules)) {
  const m = /\.\/messages\/([a-z]{2})\/([a-zA-Z0-9]+)\.ts$/.exec(path);
  if (!m) continue;
  const [, locale, domain] = m;
  if (!(locale in catalogs)) continue;
  for (const [key, value] of Object.entries(mod.default ?? {})) {
    catalogs[locale][`${domain}.${key}`] = value;
  }
}

function interpolate(msg: string, vars?: Vars): string {
  if (!vars) return msg;
  return msg.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}

// Resolve a key fully within `locale` (including plural selection) before falling
// back to English, then to the raw key so a missing string is visible, not blank.
function fromCatalog(cat: Catalog | undefined, key: string, vars?: Vars): string | undefined {
  if (!cat) return undefined;
  if (vars && typeof vars.count === 'number') {
    const plural = cat[`${key}_${vars.count === 1 ? 'one' : 'other'}`];
    if (plural !== undefined) return plural;
  }
  return cat[key];
}

export function translate(locale: Locale, key: string, vars?: Vars): string {
  const raw = fromCatalog(catalogs[locale], key, vars) ?? fromCatalog(catalogs.en, key, vars) ?? key;
  return interpolate(raw, vars);
}

const STORAGE_KEY = 'proxsyno-locale';

/** Persisted choice, else the browser's language, else English. */
function detectLocale(): Locale {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored && (LOCALES as readonly string[]).includes(stored)) return stored as Locale;
  } catch {
    /* localStorage may be unavailable (private mode) */
  }
  const nav = (navigator.languages ?? [navigator.language])
    .map((l) => l?.slice(0, 2).toLowerCase())
    .find((l) => (LOCALES as readonly string[]).includes(l ?? ''));
  return (nav as Locale) ?? 'en';
}

interface I18nValue {
  locale: Locale;
  /** User-initiated change: applies locally and persists to server prefs. */
  setLocale: (l: Locale) => void;
  /** Apply a locale from server prefs on login WITHOUT writing back. */
  hydrateLocale: (l: Locale) => void;
  t: (key: string, vars?: Vars) => string;
}

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(detectLocale);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  // Apply locally (localStorage + state) without touching the server. Used both
  // by the user-facing setter and by the server-prefs hydration on login.
  const applyLocale = useCallback((l: Locale) => {
    try {
      localStorage.setItem(STORAGE_KEY, l);
    } catch {
      /* ignore */
    }
    setLocaleState(l);
  }, []);

  const setLocale = useCallback(
    (l: Locale) => {
      applyLocale(l);
      // Persist so the choice follows the user across devices. Fire-and-forget:
      // a logged-out user (401) or a transient failure just keeps the local value.
      void api.put('/prefs/locale', { locale: l }).catch(() => {});
    },
    [applyLocale],
  );

  const t = useCallback((key: string, vars?: Vars) => translate(locale, key, vars), [locale]);

  return (
    <I18nContext.Provider value={{ locale, setLocale, hydrateLocale: applyLocale, t }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useT(): I18nValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useT must be used within I18nProvider');
  return ctx;
}
