import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { todayLocalISO } from '../lib/datePolicy';
import financeRoutes from './finance';

/**
 * Faux Prisma en mémoire : les soldes sont conservés en centimes entiers,
 * comme le fait PostgreSQL avec les colonnes Decimal(18, 2). On exerce ainsi
 * les vrais handlers HTTP (validation, transaction, arrondi) sans toucher Neon.
 */
const mocks = vi.hoisted(() => {
  const state = {
    balanceCents: 0,
    transactions: [] as Array<Record<string, unknown>>,
  };

  const toCents = (value: unknown) => Math.round(Number(value) * 100);

  const caisse = {
    findFirst: async ({ where }: any) =>
      where.id === 'c1' && where.associationId === 'a1'
        ? { id: 'c1', associationId: 'a1', name: 'Caisse test', balance: state.balanceCents / 100 }
        : null,
    updateMany: async ({ where, data }: any) => {
      if (where.id !== 'c1' || where.associationId !== 'a1') return { count: 0 };
      if (where.balance?.gte !== undefined && state.balanceCents < toCents(where.balance.gte)) {
        return { count: 0 };
      }
      const increment = data?.balance?.increment;
      const decrement = data?.balance?.decrement;
      if (increment !== undefined) state.balanceCents += toCents(increment);
      if (decrement !== undefined) state.balanceCents -= toCents(decrement);
      return { count: 1 };
    },
  };

  const transaction = {
    create: async ({ data }: any) => {
      const row = { id: `t${state.transactions.length + 1}`, ...data };
      state.transactions.push(row);
      return row;
    },
    aggregate: async () => ({ _sum: { amount: 0 } }),
  };

  const donationAllocation = {
    aggregate: async () => ({ _sum: { remainingAmount: 0 } }),
    findUnique: async () => null,
  };

  const tx = {
    caisse,
    transaction,
    donationAllocation,
    bankAccount: { updateMany: async () => ({ count: 0 }) },
    donor: { update: async () => ({}) },
    donationReceipt: { create: async () => ({}) },
  };

  const prisma = {
    caisse,
    transaction,
    donationAllocation,
    $transaction: async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
  };

  return { state, prisma };
});

vi.mock('../lib/prisma', () => ({ default: mocks.prisma }));
vi.mock('../lib/audit', () => ({ logAudit: vi.fn(async () => undefined) }));
vi.mock('../middleware/auth', () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { userId: 'u1', associationId: 'a1', role: 'super_admin' };
    next();
  },
  requirePermission: () => (_req: any, _res: any, next: any) => next(),
}));

describe('POST /api/finance/transactions — centimes exacts', () => {
  let server: Server;
  let baseUrl: string;

  beforeEach(async () => {
    mocks.state.balanceCents = 0;
    mocks.state.transactions = [];
    const app = express();
    app.use(express.json());
    app.use('/api/finance', financeRoutes);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function poster(corps: Record<string, unknown>) {
    const response = await fetch(`${baseUrl}/api/finance/transactions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        fundSource: 'caisse_physique',
        caisseId: 'c1',
        date: todayLocalISO(),
        ...corps,
      }),
    });
    return { status: response.status, body: await response.json() };
  }

  it('crédite 100,50 puis 0,10 et débite 33,33 sans perdre de centime', async () => {
    expect((await poster({ type: 'credit', amount: 100.5 })).status).toBe(201);
    expect(mocks.state.balanceCents).toBe(10_050);

    expect((await poster({ type: 'credit', amount: 0.1 })).status).toBe(201);
    expect(mocks.state.balanceCents).toBe(10_060);

    const reponse = await poster({ type: 'debit', amount: 33.33 });
    expect(reponse.status).toBe(201);
    expect(reponse.body.transaction.amount).toBe(33.33);
    expect(mocks.state.balanceCents).toBe(6_727);
    expect(mocks.state.transactions.map((t) => t.amount)).toEqual([100.5, 0.1, 33.33]);
  });

  it('arrondit une saisie 2,135 à 2,14 une seule fois', async () => {
    const reponse = await poster({ type: 'credit', amount: 2.135 });
    expect(reponse.status).toBe(201);
    expect(reponse.body.transaction.amount).toBe(2.14);
    expect(mocks.state.balanceCents).toBe(214);
  });

  it('accepte un montant décimal envoyé sous forme de chaîne', async () => {
    const reponse = await poster({ type: 'credit', amount: '100.50' });
    expect(reponse.status).toBe(201);
    expect(reponse.body.transaction.amount).toBe(100.5);
    expect(mocks.state.balanceCents).toBe(10_050);
  });
});
