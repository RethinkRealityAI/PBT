/**
 * Breed names, in the locale, for display.
 *
 * A scenario's breed is free text (Studio, Build a scenario, seed data) and is
 * stored and sent to the AI as written. In French the cards, the chat's tags
 * and History showed it in English ("Domestic Shorthair", "Mixed breed"),
 * which read as untranslated. This maps the names the app itself offers, plus
 * the short seed names, to the names Canadian-French clinics use. A breed the
 * map doesn't know is shown as written: it may be a proper name, or already
 * French.
 *
 * Display only — never rewrite the stored breed with this.
 */
import type { Locale } from '../locales';

const FR_BREEDS: Record<string, string> = {
  // Dogs
  'labrador retriever': 'Labrador retriever',
  'golden retriever': 'Golden retriever',
  'french bulldog': 'Bouledogue français',
  frenchie: 'Bouledogue français',
  'german shepherd': 'Berger allemand',
  gsd: 'Berger allemand',
  'miniature schnauzer': 'Schnauzer nain',
  'mini schnauzer': 'Schnauzer nain',
  poodle: 'Caniche',
  dachshund: 'Teckel',
  beagle: 'Beagle',
  'cavalier king charles spaniel': 'Cavalier King Charles',
  'mixed breed': 'Race mixte',
  mixed: 'Race mixte',
  // Cats
  'domestic shorthair': 'Chat domestique à poil court',
  'domestic longhair': 'Chat domestique à poil long',
  'maine coon': 'Maine coon',
  persian: 'Persan',
  siamese: 'Siamois',
  ragdoll: 'Ragdoll',
  'british shorthair': 'British shorthair',
  bengal: 'Bengal',
  sphynx: 'Sphynx',
};

/** `breed` in `locale` (French for the names the app offers; as written otherwise). */
export function localizedBreed(breed: string, locale: Locale): string {
  if (locale !== 'fr') return breed;
  const key = breed.trim().toLowerCase();
  return FR_BREEDS[key] ?? breed;
}

/** True when `breed` is one of the names this map translates. */
export function isKnownBreed(breed: string): boolean {
  return Object.prototype.hasOwnProperty.call(FR_BREEDS, breed.trim().toLowerCase());
}
