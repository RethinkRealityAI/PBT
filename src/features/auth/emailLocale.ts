/**
 * The language the app is showing right now, sent with account-email requests
 * so the reset, welcome and password-changed emails match it. LanguageProvider
 * mirrors the app locale onto `<html lang>` (en-US / fr-CA).
 */
export function appEmailLocale(): string {
  if (typeof document === 'undefined') return 'en';
  return document.documentElement.lang || 'en';
}
