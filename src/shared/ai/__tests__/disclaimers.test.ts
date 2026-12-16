import { describe, expect, it } from 'vitest';
import { stripMedicalDisclaimer, NO_DISCLAIMER_RULE } from '../disclaimers';

describe('stripMedicalDisclaimer', () => {
  it("removes Uspire's reported line and keeps the rest", () => {
    const text =
      "I hear you about the cost. Please remember, while I can provide information, nothing we discuss here is medical advice or a diagnosis. You should always speak with a healthcare professional for any health concerns. Can we talk about a small bag first?";
    expect(stripMedicalDisclaimer(text)).toBe("I hear you about the cost. Can we talk about a small bag first?");
  });

  it('keeps ordinary talk about the vet and diagnoses', () => {
    const text = 'The vet diagnosed crystals last month. My last vet gave me pills for it.';
    expect(stripMedicalDisclaimer(text)).toBe(text);
  });

  it('keeps the end-of-simulation token on its own line', () => {
    const text = "Okay, I'll try the small bag. This is not medical advice, of course.\n[END_SIMULATION]";
    expect(stripMedicalDisclaimer(text)).toBe("Okay, I'll try the small bag.\n[END_SIMULATION]");
  });

  it('handles French disclaimers', () => {
    const text = "Je comprends. Ceci ne constitue pas un avis médical. On essaie un petit sac?";
    expect(stripMedicalDisclaimer(text)).toBe('Je comprends. On essaie un petit sac?');
  });

  it('returns the original when the disclaimer is all there is', () => {
    const text = 'This is not medical advice.';
    expect(stripMedicalDisclaimer(text)).toBe(text);
  });

  it('has a prompt rule', () => {
    expect(NO_DISCLAIMER_RULE).toMatch(/NEVER add a health disclaimer/);
  });
});
