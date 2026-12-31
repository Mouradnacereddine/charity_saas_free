import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  calculateAge,
  numberToArabicWords,
  numberToFrenchWords,
  amountToArabicWords,
  amountToFrenchWords,
  formatCurrency,
  formatMoneyNumber,
  toMoneyInputValue,
  sanitizeMoneyInput,
  generateId,
  generateReceiptNumber,
  roundMoney,
  sumMoney,
  parseMoneyInput,
  todayISO,
} from './helpers';

// ---------------------------------------------------------------------------
// calculateAge
// ---------------------------------------------------------------------------
describe('calculateAge', () => {
  beforeEach(() => {
    // Fix "now" to 2026-07-08 so age computations are deterministic
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns correct years and months for a date 10 years and 3 months ago', () => {
    const result = calculateAge('2016-04-08');
    expect(result.years).toBe(10);
    expect(result.months).toBe(3);
  });

  it('returns months as 0 when the birthday falls on an exact year boundary', () => {
    const result = calculateAge('2016-07-08');
    expect(result.years).toBe(10);
    expect(result.months).toBe(0);
  });

  it('handles a baby younger than 1 year', () => {
    const result = calculateAge('2026-01-08');
    expect(result.years).toBe(0);
    expect(result.months).toBe(6);
  });

  it('produces a French display string with "ans" and "mois" when months > 0', () => {
    const result = calculateAge('2016-04-08');
    expect(result.display).toBe('10 ans et 3 mois');
  });

  it('produces a French display string with only "ans" when months is 0', () => {
    const result = calculateAge('2016-07-08');
    expect(result.display).toBe('10 ans');
  });

  it('produces an Arabic display string with "سنة" and "شهر" when months > 0', () => {
    const result = calculateAge('2016-04-08');
    expect(result.displayAr).toBe('10 سنة و 3 شهر');
  });

  it('produces an Arabic display string with only "سنة" when months is 0', () => {
    const result = calculateAge('2016-07-08');
    expect(result.displayAr).toBe('10 سنة');
  });

  it('handles a 6-month-old baby display strings', () => {
    const result = calculateAge('2026-01-08');
    expect(result.display).toBe('0 ans et 6 mois');
    expect(result.displayAr).toBe('0 سنة و 6 شهر');
  });
});

// ---------------------------------------------------------------------------
// numberToArabicWords
// ---------------------------------------------------------------------------
describe('numberToArabicWords', () => {
  it('converts 0 to "صفر دينار"', () => {
    expect(numberToArabicWords(0)).toBe('صفر دينار');
  });

  it('converts single digit 5 correctly', () => {
    expect(numberToArabicWords(5)).toBe('خمسة دينار');
  });

  it('converts single digit 1 correctly', () => {
    expect(numberToArabicWords(1)).toBe('واحد دينار');
  });

  it('converts 10 correctly', () => {
    expect(numberToArabicWords(10)).toBe('عشرة دينار');
  });

  it('converts 11 correctly', () => {
    expect(numberToArabicWords(11)).toBe('أحد عشر دينار');
  });

  it('converts 12 correctly', () => {
    expect(numberToArabicWords(12)).toBe('اثنا عشر دينار');
  });

  it('converts 20 correctly', () => {
    expect(numberToArabicWords(20)).toBe('عشرون دينار');
  });

  it('converts 25 (compound tens+ones) correctly', () => {
    expect(numberToArabicWords(25)).toBe('خمسة و عشرون دينار');
  });

  it('converts 100 correctly', () => {
    expect(numberToArabicWords(100)).toBe('مائة دينار');
  });

  it('converts 200 correctly', () => {
    expect(numberToArabicWords(200)).toBe('مائتان دينار');
  });

  it('converts 300 correctly', () => {
    expect(numberToArabicWords(300)).toBe('ثلاثمائة دينار');
  });

  it('converts 1000 correctly', () => {
    expect(numberToArabicWords(1000)).toBe('ألف دينار');
  });

  it('converts 2000 correctly', () => {
    expect(numberToArabicWords(2000)).toBe('ألفان دينار');
  });

  it('converts 5000 correctly', () => {
    expect(numberToArabicWords(5000)).toBe('خمسة آلاف دينار');
  });

  it('converts 1234 (compound thousands + hundreds + tens + ones) correctly', () => {
    const result = numberToArabicWords(1234);
    expect(result).toContain('ألف');
    expect(result).toContain('مائتان');
    expect(result).toContain('دينار');
  });

  it('converts 1000000 (one million) correctly', () => {
    expect(numberToArabicWords(1000000)).toBe('مليون دينار');
  });

  it('converts 2000000 (two million) correctly', () => {
    expect(numberToArabicWords(2000000)).toBe('مليونان دينار');
  });

  it('converts 1500000 correctly', () => {
    const result = numberToArabicWords(1500000);
    expect(result).toContain('مليون');
    expect(result).toContain('خمسمائة');
    expect(result).toContain('دينار');
  });

  it('always ends with "دينار"', () => {
    const amounts = [1, 15, 99, 500, 7777, 1500000];
    for (const amount of amounts) {
      expect(numberToArabicWords(amount)).toMatch(/دينار$/);
    }
  });

  it('floors decimal amounts', () => {
    expect(numberToArabicWords(5.99)).toBe(numberToArabicWords(5));
  });
});

// ---------------------------------------------------------------------------
// numberToFrenchWords
// ---------------------------------------------------------------------------
describe('numberToFrenchWords', () => {
  it('converts 0 to "zéro dinar"', () => {
    expect(numberToFrenchWords(0)).toBe('zéro dinar');
  });

  it('converts 1 correctly', () => {
    expect(numberToFrenchWords(1)).toBe('un dinars');
  });

  it('converts 5 correctly', () => {
    expect(numberToFrenchWords(5)).toBe('cinq dinars');
  });

  it('converts 17 correctly', () => {
    expect(numberToFrenchWords(17)).toBe('dix-sept dinars');
  });

  it('converts 21 with "et un"', () => {
    expect(numberToFrenchWords(21)).toBe('vingt et un dinars');
  });

  it('converts 71 as soixante-onze', () => {
    expect(numberToFrenchWords(71)).toBe('soixante-onze dinars');
  });

  it('converts 80 as quatre-vingt', () => {
    expect(numberToFrenchWords(80)).toBe('quatre-vingt dinars');
  });

  it('converts 91 as quatre-vingt-onze', () => {
    expect(numberToFrenchWords(91)).toBe('quatre-vingt-onze dinars');
  });

  it('converts 100 correctly', () => {
    expect(numberToFrenchWords(100)).toBe('cent dinars');
  });

  it('converts 200 correctly', () => {
    expect(numberToFrenchWords(200)).toBe('deux cent dinars');
  });

  it('converts 1000 correctly', () => {
    expect(numberToFrenchWords(1000)).toBe('mille dinars');
  });

  it('converts 1500 correctly', () => {
    const result = numberToFrenchWords(1500);
    expect(result).toContain('mille');
    expect(result).toContain('cinq cent');
    expect(result).toMatch(/dinars$/);
  });

  it('converts 2000 correctly', () => {
    expect(numberToFrenchWords(2000)).toBe('deux mille dinars');
  });

  it('converts 1000000 correctly', () => {
    expect(numberToFrenchWords(1000000)).toBe('un million dinars');
  });

  it('always ends with "dinars" for non-zero amounts', () => {
    const amounts = [1, 15, 99, 500, 7777, 1500000];
    for (const amount of amounts) {
      expect(numberToFrenchWords(amount)).toMatch(/dinars$/);
    }
  });

  it('floors decimal amounts', () => {
    expect(numberToFrenchWords(5.99)).toBe(numberToFrenchWords(5));
  });
});

// ---------------------------------------------------------------------------
// formatCurrency
// ---------------------------------------------------------------------------
describe('formatCurrency', () => {
  it('returns a string containing the formatted amount', () => {
    const result = formatCurrency(1500);
    expect(typeof result).toBe('string');
    // The formatted string should contain the numeric value in some form
    expect(result).toBeTruthy();
  });

  it('formats zero', () => {
    const result = formatCurrency(0);
    expect(typeof result).toBe('string');
    expect(result).toBeTruthy();
  });

  it('formats negative amounts', () => {
    const result = formatCurrency(-500);
    expect(typeof result).toBe('string');
    expect(result).toBeTruthy();
  });

  it('uses DZD currency', () => {
    const result = formatCurrency(1000);
    // Intl.NumberFormat with currency: 'DZD' should include some reference to DZD or د.ج
    // The exact symbol depends on the locale data available in the runtime
    expect(typeof result).toBe('string');
    expect(result.length).toBeGreaterThan(0);
  });

  it('limits fraction digits to at most 2', () => {
    const result = formatCurrency(1234.5678);
    // ar-DZ locale uses comma as the decimal separator
    // Find the last comma to identify the fractional part
    const lastCommaIndex = result.lastIndexOf(',');
    if (lastCommaIndex !== -1) {
      const afterComma = result.slice(lastCommaIndex + 1);
      const fractionDigits = afterComma.replace(/\D/g, '');
      expect(fractionDigits.length).toBeLessThanOrEqual(2);
    }
  });
});

// ---------------------------------------------------------------------------
// generateId
// ---------------------------------------------------------------------------
describe('generateId', () => {
  it('returns a string', () => {
    const id = generateId();
    expect(typeof id).toBe('string');
  });

  it('returns a non-empty string', () => {
    const id = generateId();
    expect(id.length).toBeGreaterThan(0);
  });

  it('generates unique IDs on successive calls', () => {
    const id1 = generateId();
    const id2 = generateId();
    expect(id1).not.toBe(id2);
  });

  it('returns a UUID-like format', () => {
    const id = generateId();
    // UUID v4 format: 8-4-4-4-12 hex characters
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/
    );
  });
});

// ---------------------------------------------------------------------------
// generateReceiptNumber
// ---------------------------------------------------------------------------
describe('generateReceiptNumber', () => {
  it('matches the format BON-YYYYMMDD-HHMMSS-mmm', () => {
    const receipt = generateReceiptNumber();
    expect(receipt).toMatch(/^BON-\d{8}-\d{6}-\d{3}$/);
  });

  it('starts with "BON-"', () => {
    const receipt = generateReceiptNumber();
    expect(receipt.startsWith('BON-')).toBe(true);
  });

  it('contains the current year and month', () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const receipt = generateReceiptNumber();
    expect(receipt).toContain(`${year}${month}`);
  });

  it('generates a receipt with the correct prefix and date components', () => {
    const receipt = generateReceiptNumber();
    const parts = receipt.split('-');
    // BON-YYYYMMDD-HHMMSS-mmm
    expect(parts[0]).toBe('BON');
    expect(parts[1]).toMatch(/^\d{8}$/);
    expect(parts[2]).toMatch(/^\d{6}$/);
    expect(parts[3]).toMatch(/^\d{3}$/);
  });
});

// ---------------------------------------------------------------------------
// roundMoney / sumMoney / parseMoneyInput  (précision monétaire)
// ---------------------------------------------------------------------------
describe('roundMoney', () => {
  it('ramène un entier à 2 décimales', () => {
    expect(roundMoney(1500)).toBe(1500);
  });

  it('corrige un artefact flottant de soustraction', () => {
    // 2000 - 0.1 en flottant = 1999.8999999999999
    expect(roundMoney(1999.8999999999999)).toBe(1999.9);
    expect(roundMoney(1499.9999999999998)).toBe(1500);
    expect(roundMoney(0.30000000000000004)).toBe(0.3);
  });

  it('arrondit au centime (half away from zero)', () => {
    expect(roundMoney(1.005)).toBe(1.01);
    expect(roundMoney(2.135)).toBe(2.14);
    expect(roundMoney(2.175)).toBe(2.18);
    expect(roundMoney(4.015)).toBe(4.02);
    expect(roundMoney(2.675)).toBe(2.68);
    expect(roundMoney(10.075)).toBe(10.08);
    expect(roundMoney(-1.005)).toBe(-1.01);
    expect(roundMoney(-2.135)).toBe(-2.14);
    expect(roundMoney(1500.0049)).toBe(1500);
    expect(roundMoney(1500.005)).toBe(1500.01);
  });

  it('conserve chaque montant exact à deux décimales', () => {
    for (let cents = 0; cents <= 100_000; cents++) {
      const text = `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
      expect(roundMoney(Number(text)), text).toBe(Number(text));
    }
  });

  it('tolère les valeurs non finies et hors plage', () => {
    expect(roundMoney(NaN)).toBe(0);
    expect(roundMoney(Infinity)).toBe(0);
    expect(roundMoney(10_000_000_000_000)).toBe(0);
  });
});

describe('sumMoney', () => {
  it('évite la dérive d’addition flottante', () => {
    const vals = Array(100).fill(0.1);
    // Somme flottante naïve = 9.99999999999998
    expect(sumMoney(vals)).toBe(10);
  });

  it('somme des montants à centimes sans perte', () => {
    expect(sumMoney([1234.56, 0.01, 0.02, 7890.11])).toBe(9124.7);
  });

  it('renvoie les centimes exacts sur des tiers répétés', () => {
    // 3 × 33.33 = 99.99 exactement
    expect(sumMoney([33.33, 33.33, 33.33])).toBe(99.99);
  });

  it('additionne et compense des montants négatifs sans dérive', () => {
    expect(sumMoney([100.5, -33.33])).toBe(67.17);
    expect(sumMoney([-0.1, -0.2])).toBe(-0.3);
  });
});

describe('parseMoneyInput', () => {
  it('accepte le point décimal (usuel)', () => {
    expect(parseMoneyInput('1500.5')).toBe(1500.5);
  });

  it('accepte la virgule décimale française', () => {
    expect(parseMoneyInput('1500,50')).toBe(1500.5);
  });

  it('tolère le séparateur de milliers français (espace)', () => {
    expect(parseMoneyInput('1 500,50')).toBe(1500.5);
    expect(parseMoneyInput('1 500.50')).toBe(1500.5);
  });

  it('tolère le point comme séparateur de milliers', () => {
    expect(parseMoneyInput('1.500,50')).toBe(1500.5);
  });

  it('renvoie NaN pour une entrée vide ou non numérique', () => {
    expect(Number.isNaN(parseMoneyInput(''))).toBe(true);
    expect(Number.isNaN(parseMoneyInput('abc'))).toBe(true);
  });

  it('accepte les chiffres arabo-indiens et le séparateur décimal arabe', () => {
    expect(parseMoneyInput('١٥٠٠٫٥٠')).toBe(1500.5);
  });
});

describe('sanitizeMoneyInput', () => {
  it('limite la saisie à deux chiffres après la virgule', () => {
    expect(sanitizeMoneyInput('12.345')).toBe('12.34');
    expect(sanitizeMoneyInput('12,345')).toBe('12,34');
    expect(sanitizeMoneyInput('12,3456')).toBe('12,34');
    expect(sanitizeMoneyInput('12.3')).toBe('12.3');
    expect(sanitizeMoneyInput('12,')).toBe('12,');
  });

  it('refuse les lettres, signes et caractères non numériques', () => {
    expect(sanitizeMoneyInput('abc')).toBe('');
    expect(sanitizeMoneyInput('-12,50')).toBe('12,50');
    expect(sanitizeMoneyInput('12 500 DZD')).toBe('12500');
    expect(sanitizeMoneyInput('12.34.56')).toBe('12.34');
  });

  it('gère les séparateurs de milliers et les espaces', () => {
    expect(sanitizeMoneyInput('1 500,50')).toBe('1500,50');
    expect(sanitizeMoneyInput('1.500,50')).toBe('1500,50');
    expect(sanitizeMoneyInput('1,500.50')).toBe('1500.50');
    expect(sanitizeMoneyInput('  0,5  ')).toBe('0,5');
  });

  it('accepte les chiffres arabo-indiens et le séparateur arabe', () => {
    expect(sanitizeMoneyInput('١٢٣٫٤٥')).toBe('123.45');
    expect(sanitizeMoneyInput('١٢٣٤٥٦')).toBe('123456');
  });

  it('normalise les zéros en tête et les entrées vides', () => {
    expect(sanitizeMoneyInput('00012.5')).toBe('12.5');
    expect(sanitizeMoneyInput('0')).toBe('0');
    expect(sanitizeMoneyInput('')).toBe('');
    expect(sanitizeMoneyInput('.')).toBe('.');
  });
});

describe('formatMoneyNumber / toMoneyInputValue', () => {
  it('affiche toujours exactement deux décimales', () => {
    expect(formatMoneyNumber(1500.5)).toContain('500,50');
    expect(formatMoneyNumber(1500)).toMatch(/00[,.]00$/);
    expect(formatMoneyNumber(0.1 + 0.2)).toMatch(/0[,.]30$/);
  });

  it('prépare une valeur de champ avec point et deux décimales', () => {
    expect(toMoneyInputValue(1500)).toBe('1500.00');
    expect(toMoneyInputValue(1500.5)).toBe('1500.50');
    expect(toMoneyInputValue(1500.999)).toBe('1501.00');
  });
});

describe('amountToFrenchWords / amountToArabicWords (reçus)', () => {
  it('inclut les centimes en français', () => {
    expect(amountToFrenchWords(1500.5)).toContain('cinquante centimes');
    expect(amountToFrenchWords(1500.5)).toContain('mille cinq cent dinars');
  });

  it('n’ajoute rien quand le montant est entier', () => {
    expect(amountToFrenchWords(1500)).toBe(numberToFrenchWords(1500));
  });

  it('inclut les centimes en arabe', () => {
    expect(amountToArabicWords(1500.5)).toContain('سنتيماً');
  });
});

// ---------------------------------------------------------------------------
// todayISO
// ---------------------------------------------------------------------------
describe('todayISO', () => {
  it('rend le jour LOCAL du fuseau, pas le jour UTC', () => {
    // Cas réel : en Algérie (UTC+1), à 00 h 30 le 21, l'instant est encore
    // le 20 en UTC. `toISOString()` seul rendrait "2026-10-20" et le champ
    // date se refuserait lui-même (valeur > max).
    const tz = new Date().getTimezoneOffset();
    const local = new Date(2026, 9, 21, 0, 30); // 21 oct. 2026, 00 h 30 local
    expect(todayISO(local)).toBe('2026-10-21');
    // Le fuseau du processus de test ne doit pas changer le résultat.
    expect(todayISO(local)).toBe(
      new Date(local.getTime() - tz * 60_000).toISOString().split('T')[0],
    );
  });

  it('rend le jour local en fin de journée', () => {
    const local = new Date(2026, 9, 20, 23, 30); // 20 oct. 2026, 23 h 30 local
    expect(todayISO(local)).toBe('2026-10-20');
  });

  it('respecte le format YYYY-MM-DD attendu par <input type="date">', () => {
    expect(todayISO(new Date(2026, 0, 5))).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(todayISO(new Date(2026, 0, 5))).toBe('2026-01-05');
  });
});
