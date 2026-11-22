import { PrismaClient } from '@prisma/client';
import { BADGES } from '../src/badge/badge.definitions';

// Hudson also syncs badges on startup; this seed is for fresh dev/test DBs.
const prisma = new PrismaClient();

async function main() {
  for (const badge of BADGES) {
    await prisma.badge.upsert({
      where: { key: badge.key },
      create: badge,
      update: badge,
    });
  }
}

main()
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
