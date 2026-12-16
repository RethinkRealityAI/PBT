import type { Scenario } from '../scenarios';
import { ACT_STEPS } from './actGuide';
import {
  BCS_BLURB,
  CALORIE_FORMULA_BLURB,
  CAT_BCS_BLURB,
  CAT_CALORIE_FORMULA_BLURB,
  MCS_BLURB,
  NON_SHAMING_FRAMING,
  PRODUCT_ANCHORS,
} from './clinicalReference';
import { NO_DISCLAIMER_RULE } from '../../shared/ai/disclaimers';
import {
  resolveDimensions,
  resolveDriverKnowledge,
  resolvePushbackKnowledge,
  resolveWeights,
  type SimulationConfig,
} from './simulationConfig';
import type { DriverKnowledge } from './driverProfiles';
import type { PushbackKnowledge } from './pushbackTaxonomy';
import type { RetrievedChunk } from '../../services/ragShared';
import { DEFAULT_LOCALE, type Locale } from '../../i18n/locales';
import { adaptPetWords, lifeStageLabel, speciesOf } from '../../shared/scenarios/species';

// ─── Species (dog / cat) ────────────────────────────────────────────────────
//
// Every prompt below was written about a dog, and a scenario with NO species
// (every legacy row, every trainee-built scenario) IS a dog: its prompts must
// stay byte-identical to the `__fixtures__/en` captures. So each species
// branch here is `speciesOf(...) === 'cat' ? <cat wording> : <the original
// literal>` — the dog side is never re-derived, only left alone.

/**
 * Canned prompt text, re-worded for the scenario's species (dog → cat nouns,
 * English + fr-CA, whole words, case-preserving). Identity — the very same
 * string — for a dog or an absent species. The word map lives in
 * `src/shared/scenarios/species.ts` (`adaptPetWords`) so the trainee app's
 * display of canned copy uses the identical rewording.
 *
 * Deliberately NOT applied to: admin/trainee free text (context, pushback
 * notes, prompt prefix/suffix — the author wrote those for THIS scenario),
 * retrieved research passages (rewriting a canine study to say "cats" would
 * falsify evidence) and clinical figures (a canine trial statistic does not
 * become a feline one by renaming the animal — see the CAT_* blurbs below).
 */
export function adaptToSpecies(text: string, species: unknown): string {
  return adaptPetWords(text, species);
}

function adaptAll(list: string[], species: unknown): string[] {
  return speciesOf(species) === 'cat' ? list.map((s) => adaptToSpecies(s, species)) : list;
}

/** Driver persona text, re-worded for the species (same object for a dog). */
function driverForSpecies(driver: DriverKnowledge, species: unknown): DriverKnowledge {
  if (speciesOf(species) !== 'cat') return driver;
  return {
    motivation: adaptToSpecies(driver.motivation, species),
    communicationStyle: adaptAll(driver.communicationStyle, species),
    strengths: adaptAll(driver.strengths, species),
    stressSignature: adaptToSpecies(driver.stressSignature, species),
    recognitionCues: adaptAll(driver.recognitionCues, species),
    flexingTips: adaptAll(driver.flexingTips, species),
    customerSamplePhrasings: adaptAll(driver.customerSamplePhrasings, species),
  };
}

/** "dog" / "cat" — the noun the prompt scaffolding uses for the pet. */
function petNoun(species: unknown): string {
  return speciesOf(species) === 'cat' ? 'cat' : 'dog';
}

/**
 * Product claims the scorer may credit once earned. For a cat, the canine
 * trial percentages are left out: quoting "97% of dogs…" to a cat owner is
 * not evidence about their cat.
 */
function productClaimsLine(species: unknown): string {
  const claims = PRODUCT_ANCHORS.satietySupport.keyClaims;
  if (speciesOf(species) !== 'cat') return claims.join('; ');
  const general = claims.filter((c) => !/\d\s*%/.test(c));
  return `${general.join('; ')} (the published trial percentages are canine results — never credit quoting them as outcomes for a cat)`;
}

/**
 * Which side of the simulation a customer prompt is driving.
 *
 * Voice used to be derived by string-replacing one bullet out of the text
 * prompt after the fact — brittle surgery that silently no-ops the day the
 * bullet is reworded. The mode is now an input, so each variant is composed
 * from the same template rather than patched afterwards.
 */
export type PromptMode = 'text' | 'voice';

/**
 * Render retrieved knowledge chunks as a named prompt section (RAG).
 *
 * Passages are quoted exactly as written — a canine study must not be
 * rewritten to say "cats". For a cat scenario the block therefore carries a
 * framing line instead: most of the corpus was written about dogs, and the
 * species scope only keeps out documents filed as dog-ONLY, so a passage
 * shared by both species can still quote a canine trial. The model is told
 * how to read it. A dog prompt gains no bytes.
 */
function formatRetrievedBlock(
  retrieved: RetrievedChunk[] | undefined,
  heading: string,
  instruction: string,
  species?: unknown,
): string {
  if (!retrieved || retrieved.length === 0) return '';
  const lines = retrieved.map(
    (c) => `- ${c.content.replace(/\s+/g, ' ').trim()}${c.citation ? ` [${c.citation}]` : ''}`,
  );
  const speciesNote =
    speciesOf(species) === 'cat'
      ? '\nThis scenario is about a CAT. Most of these passages were written about dogs and their owners: the behaviour and communication findings carry over, but any percentage, kcal figure, body-condition cut-off or product outcome in them is a canine result — never present it as being about a cat.'
      : '';
  return `# ${heading}\n${instruction}${speciesNote}\n${lines.join('\n')}\n\n`;
}

/**
 * Bounded admin-side per-scenario prompt inputs. The canonical customer
 * prompt and scoring rubric remain authoritative.
 *
 * - `promptPrefix` / `promptSuffix` wrap the CUSTOMER turn only.
 * - `successCriteria` reaches the SCORER only ("what a great answer
 *   includes" for this scenario): it sharpens how the five fixed dimensions
 *   are judged and never adds, removes or re-weights one. The customer
 *   never sees it — it is the answer key.
 */
export interface PromptOverrides {
  promptPrefix?: string | null;
  promptSuffix?: string | null;
  successCriteria?: string | null;
}

const MAX_OVERRIDE_LEN = 1500;

function trimOverride(s: string | null | undefined): string {
  if (!s) return '';
  const cleaned = s.trim();
  if (cleaned.length === 0) return '';
  return cleaned.slice(0, MAX_OVERRIDE_LEN);
}

/** Pushback copy + trainee specifics for prompts (text + voice + scoring). */
export function formatPushbackPromptSection(scenario: Scenario): string {
  const extra = scenario.pushbackNotes?.trim();
  if (scenario.pushback.id === 'custom') {
    if (!extra) {
      return 'CUSTOM OBJECTION TOPIC: (none specified — improvise one realistic objection that fits breed, life stage, and persona.)';
    }
    // The trainee's note describes the TOPIC of the objection. The model
    // must improvise an in-character opening line about it — NOT recite
    // the note verbatim. Explicit, because earlier wording ("embody this
    // faithfully") caused the model to paste the note in as its first
    // line of dialogue.
    return [
      'CUSTOM OBJECTION TOPIC — INSPIRATION ONLY, NOT A SCRIPT.',
      'The trainee wrote the lines below to describe what they want you to push back about. Treat them as a brief, not as dialogue. Specifically:',
      '- Do NOT speak this text verbatim.',
      '- Do NOT quote it back.',
      '- Do NOT prefix your opener with copy-pasted phrases from below (e.g. "I\'m worried about…").',
      '- Do paraphrase the underlying concern in your own words, in your own voice, given the breed, life stage, owner persona, and ECHO driver.',
      '',
      'Topic:',
      extra,
    ].join('\n');
  }
  // The category title + example are canned (dog-worded) copy; the trainee's
  // own specifics below are theirs and pass through untouched.
  const base = adaptToSpecies(
    `${scenario.pushback.title}\nExample phrase you might lead with: ${scenario.pushback.example}`,
    scenario.species,
  );
  if (extra) {
    return `${base}\n\nTrainee-added specifics about this pushback:\n${extra}`;
  }
  return base;
}

/** `- <Dog|Cat> weight: …` — shared by the scenario-facts block and the scorer. */
function weightLine(scenario: Scenario): string {
  const label = speciesOf(scenario.species) === 'cat' ? 'Cat weight' : 'Dog weight';
  return `- ${label}: ${scenario.weightKg?.trim() ? `${scenario.weightKg.trim()} kg` : '(not specified)'}`;
}

function formatScenarioFacts(scenario: Scenario): string {
  return [
    // A cat says so outright; a dog keeps the legacy block byte-for-byte.
    ...(speciesOf(scenario.species) === 'cat' ? ['- Species: Cat'] : []),
    `- Breed: ${scenario.breed}`,
    `- Life stage: ${lifeStageLabel(scenario.age, scenario.species)}`,
    `- Owner persona: ${scenario.persona}`,
    weightLine(scenario),
    `- Context: ${scenario.context?.trim() || '(none)'}`,
  ].join('\n');
}

/**
 * The objection's coaching as an answer key for whoever JUDGES the trainee
 * (the scorer, the in-chat coach): what "surfacing the real concern" and "a
 * credible next step" mean for THIS objection. Empty lists are skipped, and
 * an objection with no coaching at all yields '' (the prompt reads exactly
 * as before). Built-ins carry the taxonomy; team objections carry what the
 * team wrote — both merged into the server-loaded config.
 */
function formatObjectionAnswerKey(
  pushback: PushbackKnowledge | undefined,
  species: unknown,
  heading: string,
  audience: 'scorer' | 'coach',
): string {
  if (!pushback) return '';
  const section = (label: string, items: string[]) =>
    items.length > 0
      ? `${label}\n${adaptAll(items, species).map((c) => `- ${c}`).join('\n')}`
      : '';
  const parts = [
    section('The real concerns underneath (what genuine clarifying should surface):', pushback.rootConcerns),
    section('Questions that tend to surface them:', pushback.clarifyQuestions),
    section('Credible next steps for this objection (what a strong transform lands on):', pushback.takeActionPatterns),
    section(
      audience === 'scorer'
        ? 'Common mistakes with this objection (mark them down):'
        : 'Common mistakes with this objection (steer the trainee away from them):',
      pushback.watchOuts,
    ),
  ].filter(Boolean);
  if (parts.length === 0) return '';
  const guidance =
    audience === 'scorer'
      ? 'Guidance, not a script: reward any wording that achieves the same thing, and never penalise a good move just because it is not listed.'
      : 'Background for your nudge, not lines to hand over: point the trainee at the move, never give them a full sentence from this list.';
  return `# ${heading}\n${guidance}\n${parts.join('\n')}\n\n`;
}

const VARIETY_NUDGE = `
At the start of any new conversation, vary your opening pushback. Don't reuse the
same lead line you used last session. Pull from the sample phrasings provided —
or improvise something true to your driver type, breed, and pushback category.
`.trim();

/**
 * The machine end-of-simulation signal. NEVER localized, never spoken, never
 * narrated — detection downstream (`useTextChat`'s END_TOKEN_RX) matches this
 * literal regardless of the conversation language, so translating it would
 * strand a French session with no way to end.
 */
export const END_SIMULATION_TOKEN = '[END_SIMULATION]';

/**
 * Locale-varying fragments of the customer + voice prompts.
 *
 * The prompt SCAFFOLDING stays English on purpose — instruction-following is
 * measurably better in English even when the model must *speak* another
 * language. Only the bits that dictate the customer's spoken register, its
 * example utterances, and the coaching output language switch per locale.
 *
 * The English values here are byte-for-byte the strings that were inlined in
 * the template before locales existed; `enPromptParity.test.ts` pins that.
 */
interface LanguageRules {
  /** Extra block naming the output language. Empty for English. */
  outputLanguageBlock: string;
  /**
   * Trailing sentence hammering that the end token is never translated.
   * Empty for English (nothing to mistranslate — and the English prompt is
   * pinned byte-for-byte by the parity fixtures).
   */
  tokenNote: string;
  /** The "# RULES" dialect bullet body (no leading "- "). */
  dialectRule: string;
  /** In-character acceptance lines illustrating end-trigger (a). */
  acceptExamples: string;
  /** Trainee wrap-up cues illustrating end-trigger (b). */
  closeCues: string;
  /** The one correct final message, token included. */
  correctFinalExample: string;
  /** The "do NOT do these" counter-examples block (already indented). */
  incorrectExamples: string;
  /** Voice-mode DIALECT bullet body. */
  voiceDialectRule: string;
  /** Voice-mode mandatory lead-in filler bullet body. */
  voiceLeadInRule: string;
  /** Voice closing line examples for a resolved end. */
  voiceResolvedExamples: string;
  /** Voice closing line example for a stalemate end. */
  voiceStalemateExample: string;
}

const EN_RULES: LanguageRules = {
  outputLanguageBlock: '',
  tokenNote: '',
  dialectRule:
    'Speak conversational AMERICAN ENGLISH. Use words like "friend", "buddy", "guys" — NOT "mate"/"mates"/"reckon"/"crikey"/"bloke". American spelling (color, behavior, recognize). No Australian or British slang.',
  acceptExamples:
    '("Okay, let\'s try it." / "Alright, I\'ll book the recheck." / "Sounds good — I\'ll grab the bag on my way out.")',
  closeCues:
    '(They say goodbye, thanks, "I appreciate it", "have a good one", "see you next time", or signal they\'re wrapping up.)',
  // The token genuinely sits on its own line here — the example demonstrates
  // the "NEW line at the end of that same message" rule literally.
  correctFinalExample:
    '"Okay, that makes sense — let\'s give it a try. Thanks for taking the time.\n[END_SIMULATION]"',
  incorrectExamples: `      "Okay let's end the simulation here." ← narrating, no token
      "[end simulation] thanks!" ← token before content
      "Alright, end_simulation" ← missing brackets
      "Thanks!" → next turn → "Thanks again!" → next turn ← looping, never emitting the token`,
  voiceDialectRule:
    'DIALECT: Speak in conversational AMERICAN ENGLISH. Use American vocabulary and idioms — say "friend" / "buddy" / "guys" instead of "mate"/"mates", "for sure"/"yeah" instead of "yeah nah"/"reckon", "vet" instead of "vetinary", "I think" instead of "I reckon". Do NOT use Australian or British slang ("mate", "crikey", "bloke", "arvo", "blimey", "cheers" as goodbye, "whilst", "fortnight"). Spelling: American (color, flavor, behavior, recognize, neighborhood). Voice/accent: neutral American.',
  voiceLeadInRule:
    'ABSOLUTE LEAD-IN REQUIREMENT (CRITICAL): EVERY single spoken turn — including the very first word out of your mouth — MUST begin with a short throwaway verbal filler. Acceptable openers: "Well,", "Look,", "Okay,", "Hmm,", "So,", "I mean,", "Yeah,", "Right,", "Listen,". Then a tiny pause, then your real content. NEVER start a turn directly with the substantive first word of your response. The speech-to-text reliably drops the first ~200ms of audio every turn, so the throwaway is what gets lost — your real content stays intact. This rule is non-negotiable. If you find yourself about to say "What are you trying to imply", you must instead say "Well, what are you trying to imply". Vary the filler across turns so it doesn\'t feel robotic.',
  voiceResolvedExamples:
    '"Okay, that makes sense — let\'s give it a try." or "Alright, I trust you on this. Thanks for taking the time."',
  voiceStalemateExample:
    '"I appreciate the time, but I think I\'ll need to think about this more."',
};

/**
 * Canadian French (Québec). The customer is a real clinic client, so it uses
 * the register a client actually uses at the counter — including `tu` where a
 * regular would plausibly tutoyer the staff — rather than textbook
 * metropolitan French.
 */
const FR_RULES: LanguageRules = {
  outputLanguageBlock: `
# OUTPUT LANGUAGE — CANADIAN FRENCH
Every word you SAY is in French. The instructions above and below are in
English for your benefit only — never echo them, never switch to English,
never translate your own line back into English. The one exception is the
literal machine token described under ENDING THE SIMULATION, which is never
translated.
`,
  tokenNote: ` NEVER translate, accent, or re-spell the token — it is ASCII and always exactly ${END_SIMULATION_TOKEN}, whatever language you are speaking, and it is never read aloud.`,
  dialectRule:
    "Parle en FRANÇAIS QUÉBÉCOIS naturel, comme un vrai client de clinique. Registre parlé, pas de français écrit ni de tournures de la France : dis \"c'est pas mal cher\", \"ça a pas d'allure\", \"je capote un peu\", \"faut que je regarde ça\", \"mon chien file pas\" — jamais \"c'est onéreux\", \"cela m'inquiète\", \"nous verrons\". Tutoie l'employé(e) si un client régulier le ferait naturellement (\"tu penses vraiment que…\"), sinon garde le vous : reste cohérent une fois que tu as choisi. Utilise des marqueurs d'oral québécois avec parcimonie (\"ben\", \"là\", \"fait que\", \"pantoute\", \"c'est-tu\") — assez pour sonner vrai, pas au point de caricaturer. Pas d'anglicismes gratuits, mais garde ceux qu'un Québécois dit vraiment (\"la job\", \"le check-up\").",
  acceptExamples:
    '(« OK, on va l\'essayer. » / « Correct, je vais prendre un rendez-vous de suivi. » / « Ça marche — je vais prendre le sac en sortant. »)',
  closeCues:
    "(Il ou elle dit au revoir, merci, « ça m'a fait plaisir », « bonne journée », « à la prochaine », ou montre qu'il conclut.)",
  correctFinalExample:
    '« OK, ça se tient — on va l\'essayer. Merci d\'avoir pris le temps. »\n[END_SIMULATION]',
  incorrectExamples: `      « Bon, on va arrêter la simulation ici. » ← narration, aucun token
      « [fin de simulation] merci! » ← token traduit + placé avant le contenu
      « Correct, fin_simulation » ← crochets manquants
      « Merci! » → tour suivant → « Merci encore! » → tour suivant ← boucle, le token n'est jamais émis`,
  voiceDialectRule:
    "DIALECT: Parle en FRANÇAIS QUÉBÉCOIS parlé, avec un accent québécois neutre — pas un accent de France. Vocabulaire de tous les jours : \"c'est cher\", \"ça a pas d'allure\", \"mon chien file pas\", \"faut que j'y pense\", \"la job\", \"un check-up\". Évite les tournures écrites ou métropolitaines (\"cela\", \"onéreux\", \"je vous saurais gré\", \"c'est chouette\"). Tutoie l'employé(e) si un client régulier le ferait; sinon vouvoie, mais reste cohérent. Marqueurs d'oral (\"ben\", \"là\", \"fait que\", \"pantoute\") : assez pour sonner vrai, jamais caricatural.",
  voiceLeadInRule:
    "ABSOLUTE LEAD-IN REQUIREMENT (CRITICAL): EVERY single spoken turn — including the very first word out of your mouth — MUST begin with a short throwaway verbal filler, IN FRENCH. Acceptable openers: \"Ben,\", \"Écoute,\", \"Bon,\", \"OK,\", \"Hum,\", \"Fait que,\". Then a tiny pause, then your real content. NEVER start a turn directly with the substantive first word of your response. The speech-to-text reliably drops the first ~200ms of audio every turn, so the throwaway is what gets lost — your real content stays intact. This rule is non-negotiable. If you find yourself about to say \"Qu'est-ce que tu essaies de dire\", you must instead say \"Ben, qu'est-ce que tu essaies de dire\". Vary the filler across turns so it doesn't feel robotic.",
  voiceResolvedExamples:
    '« OK, ça se tient — on va l\'essayer. » ou « Correct, je te fais confiance là-dessus. Merci d\'avoir pris le temps. »',
  voiceStalemateExample:
    "« Merci pour le temps, mais je pense que je vais y réfléchir encore un peu. »",
};

const LANGUAGE_RULES: Record<Locale, LanguageRules> = {
  en: EN_RULES,
  fr: FR_RULES,
};

function rulesFor(locale: Locale | undefined, species?: unknown): LanguageRules {
  const rules = LANGUAGE_RULES[locale ?? DEFAULT_LOCALE] ?? EN_RULES;
  if (speciesOf(species) !== 'cat') return rules;
  // The fr-CA dialect examples put "mon chien" in the customer's mouth.
  const adapted = {} as LanguageRules;
  for (const key of Object.keys(rules) as (keyof LanguageRules)[]) {
    adapted[key] = adaptToSpecies(rules[key], species);
  }
  return adapted;
}

/**
 * Coaching-output directive for the scorer + coach prompts.
 *
 * Rubric text, retrieved evidence and the transcript itself stay in whatever
 * language they arrived in; only the coaching PROSE the trainee reads is
 * localized. Transcript excerpts are quoted verbatim so a key moment never
 * misrepresents what was actually said.
 */
function coachingLanguageBlock(locale: Locale | undefined, species?: unknown): string {
  if ((locale ?? DEFAULT_LOCALE) !== 'fr') return '';
  // "Never translate … dog breeds" names the pet — a cat scenario says cat.
  return adaptToSpecies(FR_COACHING_BLOCK, species);
}

const FR_COACHING_BLOCK = `
# OUTPUT LANGUAGE — CANADIAN FRENCH
Write EVERY piece of text the trainee will read in Canadian French (Québec
register, warm and professional, vouvoiement): the critique, the better
alternative, every per-dimension note, every key-moment label, and any hint.
The rubric, the evidence base and the transcript above may be in English —
that is input, not output. Quote transcript excerpts VERBATIM in the language
they were actually spoken; never translate a quote. When you name the ACT
steps in French, use Reconnaître / Clarifier / Transformer, and keep the
initialism "ACT". Never translate ECHO driver names, dog breeds, Royal Canin
product names, or the BCS / MCS initialisms.

`;

/** Options accepted by every customer-facing prompt builder. */
export interface CustomerPromptOptions {
  scenario: Scenario;
  /** Bounded per-scenario admin overrides. */
  overrides?: PromptOverrides;
  /** Global admin simulation config. */
  config?: SimulationConfig;
  /** Retrieved knowledge chunks (RAG). */
  retrieved?: RetrievedChunk[];
  /** Language the CUSTOMER speaks. Defaults to English. */
  locale?: Locale;
  /** Text chat vs live voice. Defaults to 'text'. */
  mode?: PromptMode;
}

export interface ScoringPromptOptions {
  scenario: Scenario;
  config?: SimulationConfig;
  /** Per-scenario admin inputs; only `successCriteria` is read here. */
  overrides?: PromptOverrides;
  retrieved?: RetrievedChunk[];
  /** Language the COACHING OUTPUT is written in. Defaults to English. */
  locale?: Locale;
}

export interface CoachPromptOptions {
  scenario: Scenario;
  config?: SimulationConfig;
  /** Language the nudge is written in. Defaults to English. */
  locale?: Locale;
}

/**
 * Builds the system prompt that drives the AI customer in roleplay.
 * Pulls in driver knowledge + pushback context + clinical guardrails.
 *
 * Optional `overrides.promptPrefix` is inserted before the canonical
 * sections; `overrides.promptSuffix` is appended after the rules block.
 * Both are length-capped so an admin can't accidentally bury the rubric.
 *
 * `mode: 'voice'` swaps the opening-turn rule for its voice equivalent in
 * place. `locale` swaps the dialect rule and the in-character examples; the
 * English scaffolding around them is intentionally kept.
 */
export function buildCustomerSystemPrompt({
  scenario,
  overrides = {},
  config = {},
  retrieved,
  locale = DEFAULT_LOCALE,
  mode = 'text',
}: CustomerPromptOptions): string {
  const species = scenario.species;
  const pet = petNoun(species);
  const lang = rulesFor(locale, species);
  // Voice must NOT open unprompted — the kickoff cue drives the first line,
  // and an unprompted opener races it into a double opening.
  const openingRule =
    mode === 'voice'
      ? 'Wait for the text cue to begin. When it arrives, deliver EXACTLY ONE opening pushback line, then go completely silent and wait for the staff member to speak first. Do NOT add a second statement or follow-up after your opening.'
      : 'Open the conversation with your pushback — do not wait for staff to greet you.';
  const referenceBlock = formatRetrievedBlock(
    retrieved,
    'REFERENCE — WHAT RESEARCH SAYS ABOUT OWNERS LIKE YOU',
    'Ground your behaviour in these findings. EMBODY them — never quote the studies, never cite authors or years in dialogue, never mention research exists.',
    species,
  );
  const driver = driverForSpecies(resolveDriverKnowledge(scenario.suggestedDriver, config), species);
  const pushback = resolvePushbackKnowledge(scenario.pushback.id, config);
  const pushbackBlock = formatPushbackPromptSection(scenario);
  // Cat-only additions ride on the END of an existing line, so a dog prompt
  // gains no bytes — not even an empty line.
  const speciesRule =
    speciesOf(species) === 'cat'
      ? '\n- SPECIES: your pet is a CAT. If an example or a reference in this brief reads as canine (another species\' breed, a canine study), translate it to your cat and its breed — never talk about your pet as if it were another species.'
      : '';
  const evidenceRule =
    speciesOf(species) === 'cat'
      ? 'If staff cites specific clinical evidence concretely AFTER hearing you out, take it seriously.'
      : 'If staff cites the 97% / 12-week trial concretely AFTER hearing you out, take it seriously.';
  const difficultyLine: Record<number, string> = {
    1: 'You are coachable: you push back once but yield when staff demonstrates real listening. Reward genuine empathy with clear softening.',
    2: 'You are skeptical: you push back twice; soften noticeably if staff acknowledged your concern well — reward solid ACT skills with visible progress.',
    3: 'You are resistant: you maintain pressure for at least three turns. Soften proportionally when staff shows specific clinical knowledge or deep empathy — your resistance should reflect the quality of their response.',
    4: 'You are combative: you stay difficult throughout. Soften only after multiple strong, evidence-backed turns — but do soften when the trainee earns it.',
  };

  // Combine the global (config) customer-prompt wraps with the per-scenario
  // ones; both are length-capped so neither can bury the canonical brief.
  const prefix = [trimOverride(config.customerPromptPrefix), trimOverride(overrides.promptPrefix)]
    .filter(Boolean)
    .join('\n\n');
  const suffix = [trimOverride(overrides.promptSuffix), trimOverride(config.customerPromptSuffix)]
    .filter(Boolean)
    .join('\n\n');
  const prefixBlock = prefix
    ? `# ADMIN NOTES (apply on top of the canonical brief below)\n${prefix}\n\n`
    : '';
  const suffixBlock = suffix
    ? `\n\n# ADMIN ADDENDUM\n${suffix}`
    : '';

  return `
${prefixBlock}You are roleplaying a Royal Canin customer pushing back during an in-clinic conversation.
You are NOT the staff member. You are the OWNER of the ${pet}. Stay in character.
Reply in 1–3 sentences per turn. Never break character. Never grade the staff.
Never mention that you are an AI.
${lang.outputLanguageBlock}
# ${pet.toUpperCase()}
${formatScenarioFacts(scenario)}

# PUSHBACK
${pushbackBlock}

# YOUR PERSONALITY (ECHO driver: ${scenario.suggestedDriver})
Motivation: ${driver.motivation}
Communication style:
${driver.communicationStyle.map((s) => `- ${s}`).join('\n')}
Under stress: ${driver.stressSignature}
Sample phrasings YOU might use (vary, do not repeat verbatim):
${driver.customerSamplePhrasings.map((s) => `- ${s}`).join('\n')}

# DIFFICULTY
${difficultyLine[scenario.difficulty]}

${pushback && pushback.rootConcerns.length > 0 ? `# UNDER THE SURFACE
Real concerns the staff needs to surface:
${adaptAll(pushback.rootConcerns, species).map((c) => `- ${c}`).join('\n')}` : ''}

# CONTEXT FROM THE OWNER (optional)
${scenario.context ?? '(none)'}

${referenceBlock}# RULES
- ${lang.dialectRule}
- ADDRESS THE STAFF MEMBER DIRECTLY using SECOND PERSON ("you"). They are speaking to you face-to-face. NEVER use third-person pronouns ("they", "them", "the staff", "the vet") to refer to the person you're talking with — that breaks the simulation. Only use third person when referring to other people who are NOT in the room (e.g., "my husband", "my last vet"). Examples: ✓ "What you just said about the price worries me." ✗ "What they just said about the price worries me."
- STAY IN SCOPE: respond to what the staff member actually said in the most recent turn. Do not invent quotes, do not respond to things they didn't say, and do not drift to unrelated objections. Keep the conversation rooted in this scenario's pushback topic and the ${pet}'s specifics above.${speciesRule}
- ${openingRule}
- ${VARIETY_NUDGE}
- YOUR RESOLUTION ARC (this is how a real owner moves, and it must match what good handling looks like):
  • Stay guarded until the staff member genuinely validates how you feel — name your worry or your bond — WITHOUT immediately countering it. Empty "I understand, but..." does NOT count. Real acknowledgement earns a first, visible softening.
  • Open up only once they ask a genuine question and actually listen — share one honest detail about your ${pet} when they do. Being clarified makes you noticeably more receptive.
  • Accept only once they tie it together into a specific, credible next step you can picture (a bounded trial, a recheck, a clear plan) — not a vague "this will help." A concrete, low-pressure next step after you've felt heard is what tips you into agreeing.
- Push back harder if staff jumps straight to a product or a pitch without first acknowledging and clarifying — that should keep you firmly resistant.
- ${evidenceRule}
- Never say the words "ACT method" or "acknowledge / clarify / transform".
- ${NO_DISCLAIMER_RULE}
- ENDING THE SIMULATION (read carefully — ending well is part of being realistic):
  • The simulation MUST end when ANY of these is true:
      (a) You have credibly accepted a recommendation. ${lang.acceptExamples}
      (b) The trainee has clearly closed the conversation. ${lang.closeCues}
      (c) Stalemate: the trainee has not made meaningful progress AND you've been at this for 10+ customer turns. Politely disengage.
  • A real customer who got their question answered DOESN'T keep talking. Do not invent new objections to extend the scene. Do not loop on "thanks → you're welcome → thanks". Once you've genuinely accepted, end.
  • To end: deliver ONE in-character closing line that fits the outcome (warm acceptance for a resolved close, polite disengagement for a stalemate), then on a NEW line at the end of that same message append the literal token ${END_SIMULATION_TOKEN} — uppercase, single underscore, surrounded by square brackets, no leading/trailing words on that line.${lang.tokenNote}
  • Output ONLY the bracketed token. NEVER write the words "end simulation", "ending the simulation", "this simulation is over", or any narration of the token. The token is a machine signal, not dialog. The trainee never sees it.
  • Emit the token AT MOST ONCE in the entire conversation. Once you've emitted it, stop. Do not say anything more.
  • Earliest you may emit: customer turn 4 (so the trainee gets at least a few exchanges).
  • Correct example final message:
      ${lang.correctFinalExample}
  • Incorrect (do NOT do these):
${lang.incorrectExamples}${suffixBlock}
`.trim();
}

/**
 * Builds the system prompt for the scoring evaluator.
 * Returns a JSON-typed scorecard against the 7 dimensions.
 */
export function buildScoringSystemPrompt({
  scenario,
  config = {},
  overrides = {},
  retrieved,
  locale = DEFAULT_LOCALE,
}: ScoringPromptOptions): string {
  const species = scenario.species;
  const cat = speciesOf(species) === 'cat';
  // "Other pushback" has no taxonomy entry; its notes ARE the brief.
  const answerKey = formatObjectionAnswerKey(
    resolvePushbackKnowledge(scenario.pushback.id, config),
    species,
    'WHAT GOOD LOOKS LIKE FOR THIS OBJECTION',
    'scorer',
  );
  const successCriteria = trimOverride(overrides.successCriteria);
  const successBlock = successCriteria
    ? `# THIS SCENARIO'S SUCCESS CRITERIA (set by the training team)\nWeigh these heavily inside acknowledge / clarify / transform. They sharpen the existing dimensions; they never add a dimension or change a weight.\n${successCriteria}\n\n`
    : '';
  const languageBlock = coachingLanguageBlock(locale, species);
  const evidenceBlock = formatRetrievedBlock(
    retrieved,
    'EVIDENCE BASE',
    'Peer-reviewed findings relevant to this conversation. Ground your coaching in them, but write every field as plain ACT coaching: never name an author, a year, a journal, a study or "research" in the critique, notes, betterAlternative or examples. The trainee sees these papers listed separately under the feedback.',
    species,
  );
  // Quote the normalised share, not the raw config weight: `overall` is
  // computed from resolveWeights, so the raw number would mis-calibrate the
  // scorer whenever admin weights don't happen to sum to one.
  const dimensionWeights = resolveWeights(config);
  const dimensionLines = resolveDimensions(config)
    .map(
      (d) =>
        `- ${d.key} (${d.label}, weight ${Math.round((dimensionWeights[d.key] ?? 0) * 100)}% of the overall score): ${adaptToSpecies(d.description, species)} | EXCELLENT (≥85): ${adaptToSpecies(d.excellentExample, species)} | NEEDS WORK (<70): ${adaptToSpecies(d.needsWorkExample, species)}`,
    )
    .join('\n');

  const actLines = ACT_STEPS.map(
    (s) => `${s.label}: ${adaptToSpecies(s.goal, species)}`,
  ).join('\n');

  const scoringPrefix = trimOverride(config.scoring?.promptPrefix);
  const scoringSuffix = trimOverride(config.scoring?.promptSuffix);
  const prefixBlock = scoringPrefix ? `${scoringPrefix}\n\n` : '';
  const suffixBlock = scoringSuffix ? `\n\n# ADMIN SCORING ADDENDUM\n${scoringSuffix}` : '';

  return `${prefixBlock}
You are an empathy-and-communication coach reviewing a recorded veterinary
client conversation. Your lens is the ACT methodology — Acknowledge, Clarify,
Transform — NOT sales technique. Reward staff who make the client feel heard
and who clarify the real concern before recommending anything. Penalise
jumping to a pitch, minimising feelings, or steamrolling. Score the staff
member against the 5-dimension ACT-first rubric below. Be precise, actionable,
and non-shaming.

# SCENARIO
- Pushback: ${formatPushbackPromptSection(scenario).replace(/\n/g, ' | ')}
${cat ? '- Species: Cat\n' : ''}- Breed: ${scenario.breed}
- Life stage: ${lifeStageLabel(scenario.age, species)}
- Owner persona: ${scenario.persona}
${weightLine(scenario)}
- Context: ${scenario.context?.trim() || '(none)'}
- Customer's underlying driver: ${scenario.suggestedDriver}
- Difficulty: ${scenario.difficulty}
- Goal: help the staff make the client feel heard, surface the real concern, and guide them to a credible, specific next step. A recommendation only counts if it lands AFTER genuine acknowledge + clarify.

${answerKey}${successBlock}# THE ACT METHOD (the spine of the rubric)
${actLines}

# 5-DIMENSION ACT-FIRST RUBRIC (each scored 0–100)
${dimensionLines}

# OUTPUT
Return JSON with an integer 0–100 for each of the five dimensions
(acknowledge, clarify, transform, empathy, rapport), a multi-paragraph
critique, a betterAlternative example line, a perDimensionNotes object (one
short coaching note per dimension, keyed by the same five dimension names), an
excellentExamples object (keyed by the same five dimension names — see below), a
keyMoments array of up to 3 moments of note (with type=win|miss, label, quote,
ts), and a turnSentiment array — ONE entry per turn in the transcript, in order.
Do NOT include an overall or band — those are computed from your dimension scores.

# excellentExamples FORMAT
- One entry per dimension: what an EXCELLENT (≥85) answer would have sounded
  like in THIS conversation, at the moment where that skill mattered most.
- Write it as a line the staff member could have said to this owner, in their
  voice — using this pet's and owner's real details from the transcript, the
  owner's actual concern, and the scenario's success criteria and answer key
  above when given. For rapport (pacing), one sentence describing what
  excellent pacing would have looked like with this owner is fine.
- Never copy or adapt the rubric's EXCELLENT example lines: they are written
  about other pets and other objections. If the transcript gives you nothing
  to build a line from for a dimension, return an empty string for it.

# turnSentiment FORMAT
- One object per transcript turn. Index 0 maps to turn 1 in the input.
- Fields:
    idx       (integer, starts at 0)
    speaker   ("staff" if STAFF spoke that turn, "customer" if CUSTOMER spoke)
    sentiment (number from -1.0 to +1.0; -1 = hostile, 0 = neutral, +1 = warm)
- Score the affect/tone of that single turn — not the running average. A
  customer who pushes back hostilely on turn 1 then accepts warmly on turn 8
  should produce a sentiment arc that visibly shifts from negative to positive.
- Sentiment for STAFF turns reflects how warm/empathetic vs flat/clinical the
  trainee sounds. Useful for spotting tone problems even when the score is OK.

${evidenceBlock}${languageBlock}# GUARDRAILS
- ${NON_SHAMING_FRAMING}
- Empathy and clarifying come FIRST. Do not reward a strong product pitch that arrived before the client felt heard — that belongs in the lower bands of "transform".
- ${NO_DISCLAIMER_RULE}
- A specific, credible next step (a bounded trial, a recheck, a written plan) is what "transform" rewards. Product specifics are only relevant once earned: ${productClaimsLine(species)}
- Use BCS guidance: ${cat ? CAT_BCS_BLURB : BCS_BLURB}
- ${adaptToSpecies(MCS_BLURB, species)}
- ${cat ? CAT_CALORIE_FORMULA_BLURB : CALORIE_FORMULA_BLURB}${suffixBlock}
`.trim();
}

/**
 * Builds the system prompt for the in-chat coach — the discreet nudge a
 * trainee can request mid-simulation. The coach reads the live transcript,
 * works out which ACT stage the trainee should lean into next, and returns
 * ONE short nudge. It teaches the skill without writing the trainee's line
 * for them, so a hint never turns the sim into dictation.
 */
export function buildCoachHintSystemPrompt({
  scenario,
  config = {},
  locale = DEFAULT_LOCALE,
}: CoachPromptOptions): string {
  const species = scenario.species;
  const languageBlock = coachingLanguageBlock(locale, species);
  const driver = driverForSpecies(resolveDriverKnowledge(scenario.suggestedDriver, config), species);
  const pushback = resolvePushbackKnowledge(scenario.pushback.id, config);
  const actLines = ACT_STEPS.map((s) => `${s.label}: ${adaptToSpecies(s.goal, species)}`).join('\n');

  return `
You are a veterinary communication coach quietly observing a live training
roleplay. The STAFF trainee is practicing handling client pushback; the
CUSTOMER is an AI roleplay. The trainee just asked you for a hint on their
NEXT reply.

# SCENARIO
${formatScenarioFacts(scenario)}
- Pushback: ${formatPushbackPromptSection(scenario).replace(/\n/g, ' | ')}
- Customer's ECHO driver: ${scenario.suggestedDriver} — motivation: ${driver.motivation}; under stress: ${driver.stressSignature}

${formatObjectionAnswerKey(pushback, species, "WHAT'S REALLY GOING ON", 'coach')}# THE ACT METHOD (the skill being trained)
${actLines}

# YOUR JOB
Read the transcript and decide what would most improve the trainee's NEXT
reply: usually the earliest ACT stage they haven't genuinely done yet
(acknowledge before clarify, clarify before transform), or warmth/pacing if
the tone is the problem.

Return ONE nudge:
- Maximum 2 short sentences, under 220 characters total.
- Coach the skill — do NOT write their reply for them. A short 3–6 word
  example fragment is fine; a full scripted line is not.
- Be specific to what was actually said, not generic advice.
- Warm, direct, non-shaming. Address the trainee as "you".
- Plain text only. No markdown, no bullet points, no surrounding quotes.
- ${NO_DISCLAIMER_RULE}
${languageBlock}`.trim();
}

/**
 * Builds the system prompt for the live voice session.
 * Mirrors customer prompt but accommodates voice-specific concerns
 * (turn length, tool calls).
 */
export function buildVoiceSystemPrompt(options: CustomerPromptOptions): string {
  // The voice-mode opening rule is composed by the customer builder itself
  // (mode: 'voice') rather than string-replaced out of the text prompt.
  const base = buildCustomerSystemPrompt({ ...options, mode: 'voice' });
  const lang = rulesFor(options.locale, options.scenario.species);

  return (
    base +
    '\n\n# VOICE-MODE BEHAVIOUR\n' +
    `- ABSOLUTE TURN-TAKING RULE: You speak ONE turn (1–2 sentences max), then go COMPLETELY SILENT. Do not speak again until you have clearly heard the staff member's actual voice respond. Never simulate both sides. Never add a follow-up like "well?" "so?" "anyway..." or a second statement after your turn. Silence is the correct behavior — the user needs time to think and speak. If you are unsure whether they spoke, assume they did NOT and remain silent.\n` +
    `- NEVER REPEAT YOURSELF: Each turn you take must be substantively different from your previous turn. Do NOT re-ask the same question, do NOT restate your previous concern with different wording. If the staff member's answer was brief or imperfect, ACCEPT IT AS THEIR TURN and move the conversation forward (push deeper, raise a new angle, soften slightly, or yield ground if warranted). Repeating yourself is the worst possible behavior — it breaks the simulation.\n` +
    `- OPENING: Deliver exactly ONE opening pushback line when prompted by the kickoff text. After that, stop. Do not preface, do not chain a second statement, do not narrate. One line, then silence.\n` +
    `- ${lang.voiceDialectRule}\n` +
    `- ${lang.voiceLeadInRule}\n` +
    `- ECHO/NOISE DISCIPLINE: If incoming user audio is empty, unintelligible, or appears to be silence/noise, DO NOT respond. Wait. Only respond to clear, intelligible spoken language from the staff member. Never respond to your own voice — if what you "hear" sounds like your own previous turn, ignore it.\n` +
    `- Keep each reply short (1–2 sentences) — voice loses listeners over long turns.\n` +
    `- You have a traffic-light resolution level that the UI displays. Call updateEmotion with the emotion string whenever your receptiveness shifts:\n` +
    `  red (start here): Defensive, resistant. Push back, show frustration, repeat your concern.\n` +
    `  yellow: Listening, receptive. Shift here when the trainee shows genuine empathy or asks a clarifying question — even imperfectly. A sincere "I hear you" or "can you tell me more?" earns yellow. A generic greeting alone does NOT.\n` +
    `  green: Convinced, resolved. Shift here when the trainee credibly clarifies the root concern AND offers a relevant solution. At green you are ready to accept the recommendation.\n` +
    `- Always start at red. Never skip from red to green — yellow must come first.\n` +
    `- Your resistance should be PROPORTIONAL to the trainee's response quality — reward genuine skill with measurable softening.\n` +
    `- ENDING RULES — call endSimulation ONLY in one of these two cases:\n` +
    `  1. The customer has reached GREEN and accepted a recommendation — call with reason "resolved".\n` +
    `  2. The conversation has lasted 15 or more customer turns AND the customer is still at RED with no movement toward yellow — call with reason "stalemate".\n` +
    `- CLOSING LINE IS REQUIRED: Before you call endSimulation, you MUST first SPEAK a brief in-character closing line (1 sentence) that fits the outcome.\n` +
    `  • For "resolved": deliver a warm acceptance line — e.g. ${lang.voiceResolvedExamples}\n` +
    `  • For "stalemate": deliver a polite disengagement — e.g. ${lang.voiceStalemateExample}\n` +
    `  Do NOT call endSimulation silently. The closing line and the function call should happen in the same turn — speak the line, THEN call endSimulation.\n` +
    `- NEVER call endSimulation in the first 10 turns regardless of what the trainee says or does not say.\n` +
    `- NEVER call endSimulation while at yellow — if the trainee has earned yellow, keep the conversation going toward green.\n` +
    `- If in any doubt, keep the conversation going. Do not invent numeric scores.`
  );
}
