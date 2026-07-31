import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;

// NOTE: Do NOT use `export * from '@prisma/client'` here.
// The API is CommonJS and loads this ESM file via `require()`. When an ESM
// module re-exports all names from a CommonJS dependency (@prisma/client) with
// `export *`, Node's require(ESM) interop drops the module's OWN local exports
// (including the `prisma` singleton above), leaving `prisma === undefined`.
// Explicit re-exports keep both the local exports and the Prisma names intact.
export { PrismaClient, Prisma, Role, Plan } from '@prisma/client';
export type * from '@prisma/client';
