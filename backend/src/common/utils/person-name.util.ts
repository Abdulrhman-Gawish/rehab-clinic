// "  Ahmed   Hassan " -> "Ahmed Hassan"
export function normalizePersonName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

// Same person name, ignoring case and extra whitespace.
export function samePersonName(a: string, b: string): boolean {
  return (
    normalizePersonName(a).toLowerCase() ===
    normalizePersonName(b).toLowerCase()
  );
}

// Words that only start a first name: "عبد الله", "أبو بكر", "Abdel Rahman",
// "El Sayed". Compared lowercased.
const FIRST_NAME_PREFIXES = new Set([
  'عبد',
  'ابو',
  'أبو',
  'abd',
  'abdel',
  'abdul',
  'abdal',
  'abu',
  'abou',
  'el',
  'al',
]);
// "Abd El Rahman": the article between the prefix and the rest.
const ARTICLES = new Set(['el', 'al', 'ال']);

/**
 * The first name of a stored name, as written: its first word, with the
 * words that complete it when it is a compound name.
 * "Laila Ahmed" -> "Laila", "عبد الرحمن محمد" -> "عبد الرحمن",
 * "Abd El Rahman Ali" -> "Abd El Rahman".
 */
export function firstNameOf(name: string): string {
  const words = normalizePersonName(name).split(' ');
  if (words.length === 1 || !FIRST_NAME_PREFIXES.has(words[0].toLowerCase())) {
    return words[0];
  }
  const parts =
    ARTICLES.has(words[1].toLowerCase()) && words.length > 2 ? 3 : 2;
  return words.slice(0, parts).join(' ');
}
