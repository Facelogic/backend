import crypto from 'node:crypto';

// Codes people read and type (invitation codes, temporary pickup codes): no look-alike characters (no 0/O, 1/I/L).
// 8 characters: 31^8 ≈ 8.5 * 10^11 combinations.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function generateReadableCode(length = 8): string {
    let code = '';
    for (let i = 0; i < length; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    return code;
}

// What the person types: case and separators (spaces, hyphens) don't matter.
export const normalizeReadableCode = (value: unknown) => String(value ?? '').toUpperCase().replace(/[\s-]/g, '');
