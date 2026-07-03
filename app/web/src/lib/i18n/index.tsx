import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from '../../api/client';

// Minimal, dependency-free i18n. Catalogs live in ./messages/<locale>/<domain>.ts
// (each a flat `export default { key: 'text' }`), glob-loaded and merged into a
// per-locale map keyed by `domain.key`. Adding a domain file needs NO change
// here — so translation work parallelises without touching shared files.
//
// English is bundled eagerly (it's the fallback, needed synchronously); de/fr/es
// load on demand — Vite groups each locale into one async chunk (see vite.config
// manualChunks), so they stay out of the initial bundle and a language switch
// pulls a single file. Until a locale's chunk lands, lookups fall back to English.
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

const catalogs: Record<string, Catalog> = { en: {}, de: {}, fr: {}, es: {} };

function mergeModule(locale: string, path: string, mod: { default?: Catalog }): void {
  const domain = /\/messages\/[a-z]{2}\/([a-zA-Z0-9]+)\.ts$/.exec(path)?.[1];
  if (!domain) return;
  for (const [key, value] of Object.entries(mod.default ?? {})) {
    catalogs[locale][`${domain}.${key}`] = value;
  }
}

// English: bundled eagerly — it's the fallback and must resolve synchronously.
const enModules = import.meta.glob<{ default: Catalog }>('./messages/en/*.ts', { eager: true });
for (const [path, mod] of Object.entries(enModules)) mergeModule('en', path, mod);

// de/fr/es: registered as dynamic imports, loaded on first use of the locale.
const lazyModules = import.meta.glob<{ default: Catalog }>([
  './messages/*/*.ts',
  '!./messages/en/*.ts',
]);
const loaded = new Set<Locale>(['en']);
const loading = new Map<Locale, Promise<void>>();

function loadLocale(locale: Locale): Promise<void> {
  if (loaded.has(locale)) return Promise.resolve();
  const inflight = loading.get(locale);
  if (inflight) return inflight;
  const prefix = `./messages/${locale}/`;
  const p = Promise.all(
    Object.entries(lazyModules)
      .filter(([path]) => path.startsWith(prefix))
      .map(async ([path, load]) => mergeModule(locale, path, await load())),
  ).then(() => {
    loaded.add(locale);
    loading.delete(locale);
  });
  loading.set(locale, p);
  return p;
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
  // Bumped when a lazy catalog finishes loading, so strings that fell back to
  // English while the chunk was in flight re-resolve to the real locale.
  const [, forceUpdate] = useState(0);

  useEffect(() => {
    document.documentElement.lang = locale;
    if (loaded.has(locale)) return;
    let cancelled = false;
    void loadLocale(locale).then(() => {
      if (!cancelled) forceUpdate((n) => n + 1);
    });
    return () => {
      cancelled = true;
    };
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
