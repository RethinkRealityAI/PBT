/**
 * fr-CA versions of the shipped transactional email templates.
 *
 * Same keys, same blocks in the same order, same {{variables}} as
 * defaults.ts: a test holds the two in step, so a change to an English
 * template without its French twin fails CI. Register: vouvoiement, Québec
 * vocabulary (« courriel »). "Pushback Training", PBT, ECHO and ACT are
 * product names and stay as they are.
 */
import type { EmailBlock } from './types';

export interface TemplateCopy {
  subject: string;
  preheader: string;
  blocks: EmailBlock[];
}

export const DEFAULT_TEMPLATES_FR: Record<string, TemplateCopy> = {
  admin_invite: {
    subject: 'Vous êtes invité au portail d’administration de {{productName}}',
    preheader:
      '{{inviterName}} vous invite à vous joindre à titre de {{roleName}}. Le lien expire dans {{expiresIn}}.',
    blocks: [
      { type: 'heading', text: 'Vous êtes invité à {{productName}}' },
      {
        type: 'paragraph',
        text: 'Bonjour {{name}}, **{{inviterName}}** vous invite au portail d’administration de {{productName}}. Acceptez ci-dessous pour choisir un mot de passe et commencer.',
      },
      {
        type: 'meta',
        items: [
          { label: 'Rôle', value: '{{roleName}}' },
          { label: 'Invitation de', value: '{{inviterName}}' },
          { label: 'Le lien expire dans', value: '{{expiresIn}}' },
        ],
      },
      { type: 'paragraph', text: '{{roleSummary}}' },
      { type: 'button', label: 'Accepter l’invitation', href: '{{acceptUrl}}' },
      {
        type: 'callout',
        tone: 'neutral',
        text: 'Cette invitation ne peut servir qu’une fois et expire dans {{expiresIn}}. Si vous ne l’attendiez pas, vous pouvez ignorer ce courriel : rien ne se passe tant que vous ne l’acceptez pas.',
      },
    ],
  },
  role_changed: {
    subject: 'Votre accès à {{productName}} a changé',
    preheader: 'Votre rôle est maintenant {{roleName}}.',
    blocks: [
      { type: 'heading', text: 'Votre accès a changé' },
      {
        type: 'paragraph',
        text: 'Bonjour {{name}}, **{{actorName}}** a modifié votre rôle dans le portail d’administration de {{productName}}.',
      },
      { type: 'meta', items: [{ label: 'Nouveau rôle', value: '{{roleName}}' }] },
      { type: 'paragraph', text: '{{roleSummary}}' },
      { type: 'button', label: 'Ouvrir le portail d’administration', href: '{{adminUrl}}' },
      {
        type: 'paragraph',
        text: 'Si cela vous semble une erreur, répondez à ce courriel ou écrivez à {{supportEmail}}.',
      },
    ],
  },
  welcome: {
    subject: 'Bienvenue à {{productName}}',
    preheader: 'Votre progression se synchronise maintenant sur tous vos appareils.',
    blocks: [
      { type: 'heading', text: 'Bienvenue, {{name}}' },
      {
        type: 'paragraph',
        text: 'Votre compte {{productName}} est prêt. Votre profil ECHO, votre historique de séances et vos fiches de pointage vous suivent maintenant sur tous les appareils où vous vous connectez.',
      },
      {
        type: 'list',
        items: [
          'Lancez un jeu de rôle quand vous le voulez, par écrit ou à voix haute',
          'Suivez vos résultats ACT d’une séance à l’autre',
          'Reprenez vos scénarios enregistrés là où vous les avez laissés',
        ],
      },
      { type: 'button', label: 'Commencer une séance', href: '{{appUrl}}' },
      {
        type: 'callout',
        tone: 'info',
        text: 'Astuce : vos données d’entraînement vous appartiennent. Vous pouvez refuser qu’elles servent à améliorer la plateforme dans les paramètres de confidentialité de votre profil.',
      },
    ],
  },
  account_disabled: {
    subject: 'Votre compte {{productName}} a été désactivé',
    preheader: 'Vous ne pourrez plus vous connecter tant qu’il ne sera pas réactivé.',
    blocks: [
      { type: 'heading', text: 'Votre compte a été désactivé' },
      {
        type: 'paragraph',
        text: 'Bonjour {{name}}, un administrateur a désactivé votre compte {{productName}}. Vous ne pourrez plus vous connecter tant qu’il ne sera pas réactivé.',
      },
      {
        type: 'callout',
        tone: 'warn',
        text: 'Vos données n’ont pas été supprimées. Si vous croyez qu’il s’agit d’une erreur, écrivez à {{supportEmail}}.',
      },
    ],
  },
  password_reset: {
    subject: 'Réinitialisez votre mot de passe {{productName}}',
    preheader: 'Le lien expire dans {{expiresIn}}.',
    blocks: [
      { type: 'heading', text: 'Réinitialisez votre mot de passe' },
      {
        type: 'paragraph',
        text: 'Bonjour {{name}}, nous avons reçu une demande de réinitialisation du mot de passe de votre compte {{productName}}. Choisissez-en un nouveau ci-dessous.',
      },
      { type: 'button', label: 'Choisir un nouveau mot de passe', href: '{{resetUrl}}' },
      {
        type: 'callout',
        tone: 'neutral',
        text: 'Ce lien expire dans {{expiresIn}} et ne peut servir qu’une fois. Si vous n’avez pas demandé de réinitialisation, vous pouvez ignorer ce courriel : votre mot de passe reste le même.',
      },
    ],
  },
  password_changed: {
    subject: 'Votre mot de passe {{productName}} a été modifié',
    preheader: 'Si ce n’était pas vous, agissez dès maintenant.',
    blocks: [
      { type: 'heading', text: 'Votre mot de passe a été modifié' },
      {
        type: 'paragraph',
        text: 'Bonjour {{name}}, le mot de passe de votre compte {{productName}} a été modifié le {{changedAt}}.',
      },
      {
        type: 'callout',
        tone: 'warn',
        text: 'Si ce n’était pas vous, réinitialisez votre mot de passe immédiatement et écrivez à {{supportEmail}}.',
      },
    ],
  },
  email_verify: {
    subject: 'Confirmez votre adresse courriel pour {{productName}}',
    preheader: 'Un seul clic et c’est fait.',
    blocks: [
      { type: 'heading', text: 'Confirmez votre adresse courriel' },
      {
        type: 'paragraph',
        text: 'Bonjour {{name}}, confirmez cette adresse pour terminer la création de votre compte {{productName}}.',
      },
      { type: 'button', label: 'Confirmer l’adresse courriel', href: '{{verifyUrl}}' },
      {
        type: 'paragraph',
        text: 'Le lien expire dans {{expiresIn}}. Si vous n’avez pas créé de compte, vous pouvez ignorer ce courriel.',
      },
    ],
  },
};

export function getDefaultTemplateFr(key: string): TemplateCopy | undefined {
  return DEFAULT_TEMPLATES_FR[key];
}
