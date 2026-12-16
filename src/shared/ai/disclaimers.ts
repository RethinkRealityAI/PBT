/**
 * Generic AI health disclaimers ("nothing we discuss here is medical advice…
 * speak with a healthcare professional") have no place in PBT: every
 * conversation is a training role-play between veterinary staff, so the line
 * breaks the scene and talks to the trainee as if they were a patient.
 * Uspire asked for it to go (Dec 2026).
 *
 * Two layers: the prompt rule tells the model not to write one, and
 * `stripMedicalDisclaimer` removes one that slips through anyway (the model's
 * own safety habit), from role-play replies, coach hints and score text.
 * Voice audio can't be edited after the fact, so voice relies on the rule.
 */

/** One prompt line, shared by the customer, voice, coach and scoring prompts. */
export const NO_DISCLAIMER_RULE =
  'NEVER add a health disclaimer such as "this is not medical advice", "nothing we discuss here is a diagnosis" or "speak with a healthcare professional". This is a training role-play for veterinary staff: a disclaimer breaks the scene.';

// Each pattern names a disclaimer, never ordinary talk about the vet or a
// diagnosis ("the vet diagnosed crystals" must survive). English and fr-CA.
const DISCLAIMER_PATTERNS: RegExp[] = [
  /\b(?:is|are|isn['’]t|aren['’]t|not|never)\s+(?:intended\s+as\s+|meant\s+as\s+|a\s+substitute\s+for\s+)?(?:professional\s+)?(?:medical|veterinary|health)\s+advice\b/i,
  /\bnothing\s+we\s+discuss(?:ed)?\s+(?:here\s+)?is\b/i,
  /\b(?:speak|talk|consult|check)\s+(?:with|to)\s+(?:a|your)\s+(?:qualified\s+)?(?:health\s?care|medical)\s+(?:professional|provider)\b/i,
  /\bwhile\s+I\s+can\s+provide\s+information\b/i,
  /\bne\s+(?:constitue|remplace|sont?)\s+(?:pas|en\s+aucun\s+cas)\s+(?:un\s+|des\s+)?(?:avis|conseils?)\s+médica(?:l|ux)\b/i,
  /\b(?:consultez|parlez\s+à|adressez-vous\s+à)\s+(?:un|une|votre)\s+professionnel(?:le)?\s+de\s+(?:la\s+)?santé\b/i,
];

// A sentence: anything up to and including its end mark, never across a line
// break (the end-of-simulation token sits alone on its own line).
const SENTENCE = /[^.!?\n]*[.!?]+["”»)]*[ \t]*|[^.!?\n]+[ \t]*/g;

/**
 * `text` without any sentence that is a health disclaimer. Returns the text
 * unchanged when nothing matches, and the original when the disclaimer was
 * all there was (an empty reply would be worse than an odd one).
 */
export function stripMedicalDisclaimer(text: string): string {
  if (!text || !DISCLAIMER_PATTERNS.some((p) => p.test(text))) return text;
  const lines = text.split('\n').map((line) => {
    const sentences = line.match(SENTENCE) ?? [line];
    return sentences
      .filter((s) => !DISCLAIMER_PATTERNS.some((p) => p.test(s)))
      .join('')
      .trimEnd();
  });
  const out = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return out || text;
}
