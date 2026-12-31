import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { moneyNumber, roundMoney } from './money';

describe('roundMoney — conservation exacte des centimes', () => {
  it('conserve tous les montants exacts à deux décimales', () => {
    for (let cents = 0; cents <= 100_000; cents++) {
      const text = `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
      const value = Number(text);
      expect(roundMoney(value), text).toBe(value);
    }
  }, 30_000);

  it('arrondit les moitiés de centime loin de zéro, sans biais binaire', () => {
    expect(roundMoney(1.005)).toBe(1.01);
    expect(roundMoney(2.135)).toBe(2.14);
    expect(roundMoney(2.175)).toBe(2.18);
    expect(roundMoney(4.015)).toBe(4.02);
    expect(roundMoney(10.075)).toBe(10.08);
    expect(roundMoney(-1.005)).toBe(-1.01);
    expect(roundMoney(-2.135)).toBe(-2.14);
  });

  it('nettoie les artefacts de calcul flottant', () => {
    expect(roundMoney(1999.8999999999999)).toBe(1999.9);
    expect(roundMoney(1499.9999999999998)).toBe(1500);
    expect(roundMoney(0.30000000000000004)).toBe(0.3);
    expect(roundMoney(0.1 + 0.2)).toBe(0.3);
  });

  it('garde les centimes exacts lors d’une addition ou d’une soustraction', () => {
    const apresCredit = roundMoney(roundMoney(100.5) + roundMoney(0.1));
    expect(apresCredit).toBe(100.6);
    expect(apresCredit.toFixed(2)).toBe('100.60');

    expect(roundMoney(roundMoney(100.5) - roundMoney(33.33))).toBe(67.17);
    expect(roundMoney(roundMoney(0.3) - roundMoney(0.1))).toBe(0.2);
  });

  it('tolère les valeurs non finies et hors plage sans produire de faux centimes', () => {
    expect(roundMoney(NaN)).toBe(0);
    expect(roundMoney(Infinity)).toBe(0);
    expect(roundMoney(-Infinity)).toBe(0);
    expect(roundMoney(10_000_000_000_000)).toBe(0);
  });
});

describe('moneyNumber — entrées JSON/PostgreSQL', () => {
  it('accepte les chaînes décimales exactes', () => {
    expect(moneyNumber('100.50')).toBe(100.5);
    expect(moneyNumber('0.07')).toBe(0.07);
    expect(moneyNumber('19.99')).toBe(19.99);
  });

  it('sérialise un montant à centimes sans dérive', () => {
    expect(JSON.stringify({ amount: moneyNumber('100.50') })).toBe('{"amount":100.5}');
    expect(JSON.stringify({ amount: moneyNumber('100.55') })).toBe('{"amount":100.55}');
    expect(JSON.stringify({ amount: moneyNumber('0.07') })).toBe('{"amount":0.07}');
  });
});

describe('schéma PostgreSQL — colonnes monétaires bornées au centime', () => {
  it('déclare tous les montants en Decimal(18, 2)', () => {
    const cwd = process.cwd();
    const schemaPath = resolve(
      cwd.endsWith('/server') ? cwd : resolve(cwd, 'server'),
      'prisma/schema.prisma',
    );
    const schema = readFileSync(schemaPath, 'utf8');
    const champsMonetaires = [
      ['Caisse', 'balance'],
      ['BankAccount', 'balance'],
      ['Donor', 'totalDonated'],
      ['Transaction', 'amount'],
      ['MedicalReferral', 'amount'],
      ['DonationReceipt', 'amount'],
      ['DonationAllocation', 'amount'],
      ['DonationAllocation', 'remainingAmount'],
    ] as const;

    for (const [model, field] of champsMonetaires) {
      const modelBlock = schema.match(new RegExp(`model ${model} \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? '';
      const fieldLine = modelBlock.match(new RegExp(`^\\s*${field}\\s+Decimal[^\\n]*$`, 'm'))?.[0] ?? '';
      expect(fieldLine, `${model}.${field}`).toContain('@db.Decimal(18, 2)');
    }
  });
});
