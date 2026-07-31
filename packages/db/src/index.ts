import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;

// NOTE: this package emits CommonJS (tsconfig.json sets module Node16 and
// package.json has no "type" field), so apps/api can `require()` it directly.
// Do NOT reintroduce an ESM entry or point `main` back at ./src/index.ts:
// require(ESM) interop drops a module's OWN local exports when it also
// `export *`s from a CJS dependency, which silently left `prisma === undefined`
// the last time this package was ESM. The explicit re-exports below are correct
// either way -- keep them.
export { PrismaClient, Prisma, Role, Plan } from '@prisma/client';
export type * from '@prisma/client';
