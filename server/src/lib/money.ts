/**
 * Précision monétaire — helper central côté serveur.
 *
 * Le schéma Prisma stocke tous les montants en `Decimal(18, 2)`. Un montant
 * reçu du client (nombre JS ou chaîne) est malgré tout converti en centimes
 * entiers AVANT toute écriture : l'arrondi par multiplication flottante
 * (`Math.round((v + EPSILON) * 100)`) se trompe sur certaines moitiés de
 * centime (2.135 -> 2.13) et ne gère pas correctement les négatifs.
 */

/** Nombre de décimales conservées pour un montant (DZD a des centimes). */
export const MONEY_SCALE = 2;

/**
 * Plafond applicatif : au-delà, un nombre JS ne distingue plus tous les
 * centimes. 10 000 milliards de dinars couvrent très largement le besoin.
 */
export const MAX_MONEY = 9_999_999_999_999.99;
const MAX_CENTS = 999_999_999_999_999n;

/**
 * Convertit un nombre JS en centimes entiers en lisant sa représentation
 * décimale la plus courte (`2.135` -> `"2.135"`), puis arrondit la moitié
 * loin de zéro. Aucune multiplication flottante n'intervient.
 */
function decimalToCents(value: number): bigint | null {
  if (!Number.isFinite(value)) return null;
  const abs = Math.abs(value);
  if (abs > MAX_MONEY) return null;

  const [coefficient, exponentPart] = abs.toString().toLowerCase().split('e');
  const exponent = exponentPart ? Number(exponentPart) : 0;
  const [integerPart, fractionPart = ''] = coefficient.split('.');
  const digits = BigInt((integerPart + fractionPart).replace(/^0+(?=\d)/, '') || '0');
  const shift = MONEY_SCALE + exponent - fractionPart.length;

  let cents: bigint;
  if (shift >= 0) {
    cents = digits * 10n ** BigInt(shift);
  } else {
    const divisor = 10n ** BigInt(-shift);
    const quotient = digits / divisor;
    const remainder = digits % divisor;
    // Moitié exacte : on s'éloigne de zéro (symétrique pour les négatifs).
    cents = remainder * 2n >= divisor ? quotient + 1n : quotient;
  }

  if (cents > MAX_CENTS) return null;
  return value < 0 ? -cents : cents;
}

function centsToNumber(cents: bigint): number {
  return Number(cents) / 100;
}

/**
 * Arrondit un montant au centime, « half away from zero », sans biais binaire.
 * Renvoie 0 pour les valeurs non finies ou au-delà de la plage monétaire sûre.
 */
export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const cents = decimalToCents(value);
  return cents === null ? 0 : centsToNumber(cents);
}

/**
 * Normalise toute valeur d'entrée (string DB, number, Decimal) en un nombre
 * arrondi au centime. À utiliser pour chaque montant avant écriture.
 */
export function moneyNumber(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  return roundMoney(n);
}
