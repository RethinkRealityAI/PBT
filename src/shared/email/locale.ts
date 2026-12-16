/**
 * Email language.
 *
 * Transactional mail goes out in the recipient's language: the app's current
 * language when the request comes from the app, otherwise `profiles.locale`
 * (kept in step with the app by useCloudSync). Anything we can't place falls
 * back to English.
 *
 * Dependency-free: imported by the functions and by the admin preview.
 */

export type EmailLocale = 'en' | 'fr';

export const EMAIL_LOCALES: readonly EmailLocale[] = ['en', 'fr'];

/** 'fr', 'fr-CA', 'FR' → 'fr'; anything else (or nothing) → 'en'. */
export function toEmailLocale(value: unknown): EmailLocale {
  return typeof value === 'string' && /^fr(?:[-_][a-z]{2})?$/i.test(value.trim()) ? 'fr' : 'en';
}

/** True only for a value that names a supported email language. */
export function isEmailLocaleTag(value: unknown): boolean {
  return typeof value === 'string' && /^(?:en|fr)(?:[-_][a-z]{2})?$/i.test(value.trim());
}

interface LayoutCopy {
  /** `<html lang>` */
  htmlLang: string;
  /** Footer lead-in before the support address. */
  questions: string;
  /** Replaces the brand's footer note only while it is still the shipped default. */
  defaultFooterNote: string;
}

export const LAYOUT_COPY: Record<EmailLocale, LayoutCopy> = {
  en: {
    htmlLang: 'en',
    questions: 'Questions?',
    defaultFooterNote:
      'You received this email because your address is registered with Pushback Training.',
  },
  fr: {
    htmlLang: 'fr-CA',
    questions: 'Des questions?',
    defaultFooterNote:
      'Vous recevez ce courriel parce que votre adresse est inscrite à Pushback Training.',
  },
};

/**
 * Link lifetimes are passed to templates as English phrases ("1 hour",
 * "7 days"). Turn them into French when the email is French.
 */
export function localizeDuration(value: string, locale: EmailLocale): string {
  if (locale === 'en') return value;
  const m = /^\s*(\d+)\s*(minute|hour|day|week)s?\s*$/i.exec(value);
  if (!m) return value;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  const fr: Record<string, [string, string]> = {
    minute: ['minute', 'minutes'],
    hour: ['heure', 'heures'],
    day: ['jour', 'jours'],
    week: ['semaine', 'semaines'],
  };
  const [one, many] = fr[unit];
  return `${n} ${n > 1 ? many : one}`;
}

/** A timestamp for "your password was changed on …", in the email's language. */
export function formatEmailDateTime(date: Date, locale: EmailLocale): string {
  const fmt = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-CA' : 'en-GB', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'UTC',
  });
  return `${fmt.format(date)} UTC`;
}
