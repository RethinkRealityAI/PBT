import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeFakeSupabase } from './fakeSupabase';
import { profileLocale, resolveTemplate, sendTemplateEmail } from '../_shared/mailer';

type AnyClient = Parameters<typeof resolveTemplate>[0];

const settings = {
  provider: 'resend' as const,
  fromEmail: 'support@example.com',
  fromName: 'Pushback Training',
  replyTo: '',
  resendApiKey: 're_test',
  smtpHost: '',
  smtpPort: 587,
  smtpUser: '',
  smtpPass: '',
  smtpSecure: false,
  appBaseUrl: 'https://app.example.com',
  brand: {
    productName: 'Pushback Training',
    logoText: 'P',
    accent: '#db0027',
    accentDeep: '#b6001f',
    siteUrl: 'https://app.example.com',
    supportEmail: 'support@example.com',
    footerNote: 'You received this email because your address is registered with Pushback Training.',
  },
  origin: { credentials: 'env' as const, sender: 'env' as const },
};

afterEach(() => vi.unstubAllGlobals());

describe('resolveTemplate in French', () => {
  it('uses the shipped French wording when no admin copy exists', async () => {
    const sb = makeFakeSupabase();
    const out = await resolveTemplate(sb.client as unknown as AnyClient, 'password_reset', 'fr');
    expect(out?.locale).toBe('fr');
    expect(out?.template.subject).toBe('Réinitialisez votre mot de passe {{productName}}');
  });

  it('keeps an admin’s on/off switch but uses French wording over an English edit', async () => {
    const sb = makeFakeSupabase({
      email_templates: () => ({
        data: {
          key: 'welcome',
          name: 'Welcome',
          subject: 'Edited English subject',
          preheader: 'x',
          blocks: [{ type: 'paragraph', text: 'Edited' }],
          html_override: '<p>Custom English HTML</p>',
          enabled: false,
        },
      }),
    });
    const out = await resolveTemplate(sb.client as unknown as AnyClient, 'welcome', 'fr');
    expect(out?.enabled).toBe(false);
    expect(out?.template.subject).toBe('Bienvenue à {{productName}}');
    expect(out?.template.htmlOverride).toBeNull();

    const en = await resolveTemplate(sb.client as unknown as AnyClient, 'welcome', 'en');
    expect(en?.template.subject).toBe('Edited English subject');
    expect(en?.template.htmlOverride).toBe('<p>Custom English HTML</p>');
  });

  it('falls back to English for a template with no French version', async () => {
    const sb = makeFakeSupabase({
      email_templates: () => ({
        data: { key: 'custom_note', name: 'Custom', subject: 'Hi', preheader: '', blocks: [], enabled: true },
      }),
    });
    const out = await resolveTemplate(sb.client as unknown as AnyClient, 'custom_note', 'fr');
    expect(out?.locale).toBe('en');
    expect(out?.template.subject).toBe('Hi');
  });
});

describe('sendTemplateEmail in French', () => {
  it('sends French copy with a French link lifetime and logs the language', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const sb = makeFakeSupabase();

    const res = await sendTemplateEmail({
      sb: sb.client as unknown as AnyClient,
      templateKey: 'password_reset',
      to: 'anne@example.com',
      settings,
      locale: 'fr',
      vars: { name: 'Anne', resetUrl: 'https://app.example.com/reset#x', expiresIn: '1 hour' },
    });

    expect(res.ok).toBe(true);
    const sent = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(sent.subject).toBe('Réinitialisez votre mot de passe Pushback Training');
    expect(sent.text).toContain('Ce lien expire dans 1 heure');
    expect(sent.html).toContain('<html lang="fr-CA">');
    const log = sb.firstOp('email_log', 'insert');
    expect((log?.args[0] as { meta: { locale: string } }).meta.locale).toBe('fr');
  });

  it('stays English when no language is given', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const sb = makeFakeSupabase();
    await sendTemplateEmail({
      sb: sb.client as unknown as AnyClient,
      templateKey: 'password_reset',
      to: 'a@example.com',
      settings,
      vars: { name: 'A', resetUrl: 'https://x/y', expiresIn: '1 hour' },
    });
    const sent = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(sent.subject).toBe('Reset your Pushback Training password');
    expect(sent.text).toContain('This link expires in 1 hour');
  });
});

describe('profileLocale', () => {
  it('reads the language the user picked in the app', async () => {
    const sb = makeFakeSupabase({ profiles: () => ({ data: { locale: 'fr' } }) });
    expect(await profileLocale(sb.client as unknown as AnyClient, 'u1')).toBe('fr');
  });

  it('is English with no user or no profile', async () => {
    const sb = makeFakeSupabase();
    expect(await profileLocale(sb.client as unknown as AnyClient, null)).toBe('en');
    expect(await profileLocale(sb.client as unknown as AnyClient, 'u1')).toBe('en');
  });
});
