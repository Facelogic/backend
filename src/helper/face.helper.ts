// Same formula as Human's match.similarity (Euclidean distance, multiplier 25, normalized to 0.2..0.8), so the server
// and the front see the same values. Descriptors of different engines / versions are not comparable.
const MULTIPLIER = 25;
const MIN = 0.2;
const MAX = 0.8;

// Similarity of two descriptors, 0..100.
export function faceSimilarity(a: readonly number[], b: readonly number[]): number {
    if (!a.length || a.length !== b.length) return 0;
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += (a[i]! - b[i]!) ** 2;
    const distance = Math.round(100 * MULTIPLIER * sum) / 100;
    if (distance === 0) return 100;
    const normalized = (1 - Math.sqrt(distance) / 100 - MIN) / (MAX - MIN);
    return Math.round(100 * Math.max(Math.min(normalized, 1), 0));
}
