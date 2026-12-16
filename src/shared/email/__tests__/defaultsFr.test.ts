import { describe, expect, it } from 'vitest';
import { DEFAULT_TEMPLATES, sampleVars } from '../defaults';
import { DEFAULT_TEMPLATES_FR } from '../defaultsFr';
import { renderEmail, templateVariables } from '../render';
import {
  formatEmailDateTime,
  isEmailLocaleTag,
  localizeDuration,
  toEmailLocale,
} from '../locale';
import type { EmailBlock, EmailTemplate } from '../types';

const blockStrings = (b: EmailBlock): string[] => {
  switch (b.type) {
    case 'heading':
    case 'paragraph':
    case 'callout':
    case 'code':
      return [b.text];
    case 'button':
      return [b.label, b.href];
    case 'list':
      return b.items;
    case 'meta':
      return b.items.flatMap((i) => [i.label, i.value]);
    case 'divider':
      return [];
  }
};

const tokens = (strings: string[]): string[] =>
  [...new Set(strings.flatMap((s) => [...s.matchAll(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g)].map((m) => m[1])))].sort();

describe('French email templates', () => {
  it('has a French version of every shipped template, and nothing extra', () => {
    expect(Object.keys(DEFAULT_TEMPLATES_FR).sort()).toEqual(DEFAULT_TEMPLATES.map((t) => t.key).sort());
  });

  for (const en of DEFAULT_TEMPLATES) {
    describe(en.key, () => {
      const fr = DEFAULT_TEMPLATES_FR[en.key];

      it('keeps the same blocks in the same order', () => {
        expect(fr.blocks.map((b) => b.type)).toEqual(en.blocks.map((b) => b.type));
        fr.blocks.forEach((b, i) => {
          const e = en.blocks[i];
          if (b.type === 'button' && e.type === 'button') expect(b.href).toBe(e.href);
          if (b.type === 'callout' && e.type === 'callout') expect(b.tone).toBe(e.tone);
          if ((b.type === 'list' || b.type === 'meta') && b.type === e.type) {
            expect(b.items.length).toBe(e.items.length);
          }
        });
      });

      it('uses exactly the same variables', () => {
        const enTokens = tokens([en.subject, en.preheader, ...en.blocks.flatMap(blockStrings)]);
        const frTokens = tokens([fr.subject, fr.preheader, ...fr.blocks.flatMap(blockStrings)]);
        expect(frTokens).toEqual(enTokens);
      });

      it('is actually translated', () => {
        expect(fr.subject).not.toBe(en.subject);
        const enText = en.blocks.flatMap(blockStrings);
        const frText = fr.blocks.flatMap(blockStrings);
        frText.forEach((s, i) => {
          if (/^\{\{[^}]+\}\}$/.test(s.trim())) return; // pure variable, e.g. {{roleSummary}}
          expect(s, `block string ${i}`).not.toBe(enText[i]);
        });
      });

      it('renders as a French email with every variable filled', () => {
        const template: EmailTemplate = { ...en, subject: fr.subject, preheader: fr.preheader, blocks: fr.blocks };
        const out = renderEmail({ template, vars: sampleVars(en.key), brand: { supportEmail: 'aide@example.com' }, locale: 'fr' });
        expect(out.html).toContain('<html lang="fr-CA">');
        expect(out.html).not.toMatch(/\{\{/);
        expect(out.text).toContain('Des questions? aide@example.com');
        expect(templateVariables(template).every((v) => en.variables.some((d) => d.key === v) || ['productName', 'siteUrl', 'supportEmail'].includes(v))).toBe(true);
      });
    });
  }
});

describe('email layout language', () => {
  const template: EmailTemplate = {
    key: 't',
    name: 't',
    description: '',
    subject: 's',
    preheader: 'p',
    blocks: [{ type: 'paragraph', text: 'x' }],
  };

  it('stays English by default', () => {
    const out = renderEmail({ template, brand: { supportEmail: 'help@example.com' } });
    expect(out.html).toContain('<html lang="en">');
    expect(out.text).toContain('Questions? help@example.com');
    expect(out.text).toContain('You received this email because');
  });

  it('swaps the shipped footer note for French', () => {
    const out = renderEmail({ template, locale: 'fr' });
    expect(out.text).toContain('Vous recevez ce courriel parce que');
    expect(out.text).not.toContain('You received this email');
  });

  it('never replaces a footer note an admin wrote', () => {
    const out = renderEmail({ template, locale: 'fr', brand: { footerNote: 'Royal Canin Canada' } });
    expect(out.text).toContain('Royal Canin Canada');
  });
});

describe('email locale helpers', () => {
  it('maps app language tags to an email language', () => {
    expect(toEmailLocale('fr-CA')).toBe('fr');
    expect(toEmailLocale('FR')).toBe('fr');
    expect(toEmailLocale('en-US')).toBe('en');
    expect(toEmailLocale('de')).toBe('en');
    expect(toEmailLocale(undefined)).toBe('en');
    expect(toEmailLocale('french')).toBe('en');
  });

  it('only accepts real language tags as a request', () => {
    expect(isEmailLocaleTag('fr-CA')).toBe(true);
    expect(isEmailLocaleTag('en')).toBe(true);
    expect(isEmailLocaleTag('de')).toBe(false);
    expect(isEmailLocaleTag(42)).toBe(false);
    expect(isEmailLocaleTag(undefined)).toBe(false);
  });

  it('translates link lifetimes', () => {
    expect(localizeDuration('1 hour', 'fr')).toBe('1 heure');
    expect(localizeDuration('24 hours', 'fr')).toBe('24 heures');
    expect(localizeDuration('7 days', 'fr')).toBe('7 jours');
    expect(localizeDuration('1 day', 'fr')).toBe('1 jour');
    expect(localizeDuration('7 days', 'en')).toBe('7 days');
    expect(localizeDuration('soon', 'fr')).toBe('soon');
  });

  it('formats the change time in the email language', () => {
    const d = new Date(Date.UTC(2026, 11, 16, 14, 22));
    expect(formatEmailDateTime(d, 'fr')).toMatch(/16 décembre 2026.*UTC$/);
    expect(formatEmailDateTime(d, 'en')).toMatch(/16 December 2026.*14:22 UTC$/);
  });
});
