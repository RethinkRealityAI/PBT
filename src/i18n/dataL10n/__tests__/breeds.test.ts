import { describe, expect, it } from 'vitest';
import { localizedBreed } from '../breeds';
import { localizedSessionSummary } from '../pushbacks';
import { POPULAR_BREEDS } from '../../../shared/scenarios/species';
import { BREEDS } from '../../../data/scenarios';

describe('localizedBreed', () => {
  it('gives every breed the app offers a French name', () => {
    for (const b of [...POPULAR_BREEDS.dog, ...POPULAR_BREEDS.cat, ...BREEDS]) {
      expect(localizedBreed(b, 'fr'), b).not.toBe('');
    }
    expect(localizedBreed('Domestic Shorthair', 'fr')).toBe('Chat domestique à poil court');
    expect(localizedBreed('Mixed breed', 'fr')).toBe('Race mixte');
    expect(localizedBreed('French Bulldog', 'fr')).toBe('Bouledogue français');
    expect(localizedBreed('  siamese ', 'fr')).toBe('Siamois');
  });

  it('leaves English and unknown breeds as written', () => {
    expect(localizedBreed('Domestic Shorthair', 'en')).toBe('Domestic Shorthair');
    expect(localizedBreed('Shiba Inu', 'fr')).toBe('Shiba Inu');
  });

  it('localizes the breed in a session summary', () => {
    expect(localizedSessionSummary('Cost / price pushback · Mixed', 'cost', 'fr')).toMatch(/ · Race mixte$/);
    expect(localizedSessionSummary('Cost / price pushback · Mixed', 'cost', 'en')).toBe('Cost / price pushback · Mixed');
  });
});
