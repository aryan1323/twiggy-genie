import type { Allergen, Diet } from "./types";

/** Everyday words for each allergen. "nuts" is ambiguous, so it means both kinds. */
const WORDS: Record<string, Allergen[]> = {
  peanut: ["peanut"], peanuts: ["peanut"], groundnut: ["peanut"], groundnuts: ["peanut"], moongphali: ["peanut"],
  nut: ["peanut", "tree_nut"], nuts: ["peanut", "tree_nut"],
  "tree nut": ["tree_nut"], "tree nuts": ["tree_nut"], cashew: ["tree_nut"], cashews: ["tree_nut"], almond: ["tree_nut"],
  almonds: ["tree_nut"], walnut: ["tree_nut"], walnuts: ["tree_nut"], pistachio: ["tree_nut"], pistachios: ["tree_nut"],
  dairy: ["dairy"], milk: ["dairy"], lactose: ["dairy"], cheese: ["dairy"], doodh: ["dairy"],
  gluten: ["gluten"], wheat: ["gluten"], soy: ["soy"], soya: ["soy"], egg: ["egg"], eggs: ["egg"], anda: ["egg"],
  shellfish: ["shellfish"], prawn: ["shellfish"], prawns: ["shellfish"], shrimp: ["shellfish"], crab: ["shellfish"], crabs: ["shellfish"],
};

export function normaliseAllergen(raw: string): Allergen[] | null {
  return WORDS[raw.trim().toLowerCase().replace(/[_-]+/g, " ")] ?? null;
}

export interface SpokenConstraints { allergens: Allergen[]; diet: Diet | null; maxTotal: number | null; maxEta: number | null }
export const noConstraints: SpokenConstraints = { allergens: [], diet: null, maxTotal: null, maxEta: null };

const word = `(?:${Object.keys(WORDS).sort((a, b) => b.length - a.length).join("|")})\\b`;
const NEGATED = new RegExp(
  `\\b(?:no|without|avoid|minus|allergic to|allergy to|can'?t (?:eat|have)|cannot (?:eat|have)|don'?t eat|bina)\\s+(?:any\\s+)?(${word}(?:(?:\\s*,\\s*|\\s+)(?:and\\s+|or\\s+|no\\s+)?${word})*)`, "g");
const SUFFIXED = new RegExp(`\\b(${word})[\\s-]*(?:free|allergy|allergies|allergic|nahi|mat)\\b`, "g");
const LISTED = new RegExp(`\\b${word}`, "g");

/**
 * Reads limits straight from the user's words, so the agent's code can apply them even if the model forgets.
 * Tuned to miss unusual phrasing rather than to invent limits.
 */
export function parseConstraints(input: string): SpokenConstraints {
  const text = input.toLowerCase().replace(/’/g, "'");
  const allergens = new Set<Allergen>();
  for (const re of [NEGATED, SUFFIXED])
    for (const m of text.matchAll(re)) for (const w of m[1].match(LISTED) ?? []) WORDS[w]?.forEach((a) => allergens.add(a));

  const self = text.match(/\b(?:i am|i'm|im|main|we are|we're)\s+(?:an?\s+)?(?:pure\s+|strictly\s+|strict\s+)?(jain|eggetarian|vegetarian|veg)\b/)?.[1];
  const diet: Diet | null = !self ? null : self === "jain" ? "jain" : self === "eggetarian" ? "eggetarian" : "veg";

  const price = text.match(/\b(?:under|below|within|less than|upto|up to|max(?:imum)?|budget(?: of| is)?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})\b(?!\s*(?:min|m\b|hour))/)
    ?? text.match(/(?:₹|rs\.?\s*)?(\d{2,5})\s*(?:rupees?|rs)?\s*(?:se kam|ke andar|or less|max)\b/);
  const eta = text.match(/\b(?:in|within|under|by|less than)\s+(?:the next\s+)?(\d{1,3})\s*(?:min|mins|minutes|m)\b/);
  return { allergens: [...allergens], diet, maxTotal: price ? Number(price[1]) : null, maxEta: eta ? Number(eta[1]) : null };
}

const GROUP = /\bfor\b[^.?!]*\b(?:friends|family|guests|everyone|everybody|colleagues|team|office|party|group|all of us|us all)\b|\b(?:doston|dosto|parivar|mehmano|gharwalo|family|friends)\s+ke\s+li?ye\b/;
const COUNT = /\d|\b(?:two|three|four|five|six|seven|eight|nine|ten|dozen|couple|do|teen|char|chaar|paanch|chhe|saat|aath|nau|das)\b/;
const BARE = /^(?:(?:hi|hey|hello|please|genie|can you|could you|i want to|i'd like to|i want|i need|i'd like)[\s,]+)*(?:(?:order|get|bring|find|buy)\s+(?:me\s+)?)?(?:some\s+)?(?:something|food|a meal|lunch|dinner|breakfast|eat|order|kuch|khana)(?:\s+(?:to eat|for me|nice|good|tasty|please|mangao|mangwao|order karo|order kar do|chahiye|khana hai))*[\s.!]*$/;
/** What a request leaves open that Genie must not guess: how many people, or anything at all to go on. */
export function unclear(input: string): "headcount" | "taste" | null {
  const text = input.toLowerCase().replace(/’/g, "'").trim();
  if (GROUP.test(text) && !COUNT.test(text)) return "headcount";
  return BARE.test(text) ? "taste" : null;
}

const LIFTS_LIMIT = /\b(?:any price|no (?:price )?limit|(?:ignore|forget|drop|remove) (?:the |my )?(?:budget|limit|price)|(?:over|above) (?:the )?(?:budget|limit) is (?:fine|ok|okay))\b/;
/** Allergies and diet accumulate; a newer price or time limit replaces the older one. */
export function mergeConstraints(old: SpokenConstraints, text: string): SpokenConstraints {
  const now = parseConstraints(text);
  return {
    allergens: [...new Set([...old.allergens, ...now.allergens])],
    diet: now.diet === "jain" || !old.diet ? (now.diet ?? old.diet) : old.diet,
    maxTotal: LIFTS_LIMIT.test(text.toLowerCase()) ? null : (now.maxTotal ?? old.maxTotal),
    maxEta: now.maxEta ?? old.maxEta,
  };
}

const YES = new Set("yes yeah yep yup ya sure ok okay confirm confirmed haan han haa ha ji theek thik proceed 👍 हाँ हां".split(" "));
const FILLER = new Set("please pls go ahead place it the order that this my now thanks thank you hai kar karo do kardo and looks good perfect great place".split(" "));
/** True only when the whole message is a plain yes. "Yes but make it two" is not. */
export function isPlainYes(text: string): boolean {
  const words = text.toLowerCase().replace(/[.,!]/g, " ").split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 8) return false;
  const phrase = /\b(go ahead|place (?:it|the order|my order|order)|order it|kar do|kardo)\b/.test(words.join(" "));
  return words.every((w) => YES.has(w) || FILLER.has(w)) && (phrase || words.some((w) => YES.has(w)));
}
