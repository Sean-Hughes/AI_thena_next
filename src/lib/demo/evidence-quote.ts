function normalize(value: string) {
  return value
    .normalize("NFKC")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function words(value: string) {
  return normalize(value).match(/[a-z0-9]+(?:'[a-z0-9]+)?/g) ?? [];
}

function sentenceCandidates(source: string) {
  return source
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

/**
 * Returns an exact excerpt from the student's submission when a model quote is
 * the same text with harmless punctuation/whitespace changes, or a close
 * sentence-level rendering. Fabricated or weakly related quotes return null.
 */
export function resolveEvidenceQuote(source: string, proposed: string | null | undefined) {
  if (!proposed?.trim()) return null;
  const normalizedSource = normalize(source);
  const normalizedProposed = normalize(proposed);
  if (normalizedSource.includes(normalizedProposed)) {
    const exact = source.split(/\s+/);
    const proposedWords = proposed.trim().split(/\s+/).length;
    const targetWords = words(proposed);
    for (let start = 0; start < exact.length; start += 1) {
      const candidate = exact.slice(start, start + proposedWords).join(" ");
      if (normalize(candidate) === normalizedProposed) return candidate.slice(0, 220);
      if (words(candidate).join(" ") === targetWords.join(" ")) return candidate.slice(0, 220);
    }
    return proposed.trim().slice(0, 220);
  }

  const proposedTokens = new Set(words(proposed));
  if (proposedTokens.size < 4) return null;
  let best: { sentence: string; overlap: number } | null = null;
  for (const sentence of sentenceCandidates(source)) {
    const sentenceTokens = words(sentence);
    if (sentenceTokens.length < 4) continue;
    const common = sentenceTokens.filter((token) => proposedTokens.has(token)).length;
    const overlap = common / Math.max(sentenceTokens.length, proposedTokens.size);
    if (!best || overlap > best.overlap) best = { sentence, overlap };
  }
  return best && best.overlap >= 0.72 ? best.sentence.slice(0, 220) : null;
}

