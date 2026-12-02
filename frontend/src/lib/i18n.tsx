import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import viewerTranslations from './viewer-translations';
import homeTranslations from './home-translations';
import adminTranslations from './admin-translations';

export type Language = 'zh' | 'en';
type Params = Record<string, string | number>;
const dictionaries: Record<string, string> = { ...homeTranslations, ...adminTranslations, ...viewerTranslations };
const reverse = new Map(Object.entries(dictionaries).map(([zh, en]) => [en, zh]));
export function registerTranslations(entries: Record<string, string>) {
  Object.assign(dictionaries, entries);
  Object.entries(entries).forEach(([zh, en]) => reverse.set(en, zh));
}
export function translate(text: string, language: Language, params: Params = {}) {
  // Messages already queued before a language change must also switch back.
  const source = dictionaries[text] ? text : reverse.get(text) || text;
  const result = language === 'en' ? dictionaries[source] || source : source;
  return result.replace(/\{(\w+)\}/g, (match, key: string) => String(params[key] ?? match));
}
const Context = createContext({ language: 'zh' as Language, toggle: () => {}, t: (text: string, params?: Params) => translate(text, 'zh', params) });
export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>(() => {
    try { return localStorage.getItem('cts-language') === 'en' ? 'en' : 'zh'; } catch { return 'zh'; }
  });
  useEffect(() => { document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN'; }, [language]);
  const value = useMemo(() => ({ language, toggle: () => setLanguage(current => {
    const next = current === 'zh' ? 'en' : 'zh';
    try { localStorage.setItem('cts-language', next); } catch { /* Storage is optional. */ }
    return next;
  }), t: (text: string, params?: Params) => translate(text, language, params) }), [language]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useI18n() { return useContext(Context); }
export function LanguageSwitch() {
  const { language, toggle } = useI18n();
  return <button type="button" className="ghost-btn language-switch" onClick={toggle} aria-label={language === 'zh' ? 'Switch to English' : '切换为中文'} lang={language === 'zh' ? 'en' : 'zh-CN'}>{language === 'zh' ? 'English' : '中文'}</button>;
}
