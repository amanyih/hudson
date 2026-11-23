import { PrismaClient } from '@prisma/client';
import { BADGES } from '../src/badge/badge.definitions';

// Hudson also syncs badges on startup; this seed is for fresh dev/test DBs.
const prisma = new PrismaClient();

async function main() {
  for (const [sort, badge] of BADGES.entries()) {
    await prisma.badge.upsert({
      where: { key: badge.key },
      create: { ...badge, sort },
      update: { ...badge, sort },
    });
  }
}

main()
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
