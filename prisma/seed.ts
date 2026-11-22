import { BadgeType, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const badges = [
  {
    key: 'practice_50_wpm',
    name: '50 WPM',
    description: 'Reach at least 50 WPM on a completed practice test.',
    icon: 'gauge',
    xp: 100,
    type: BadgeType.WPM,
  },
  {
    key: 'practice_95_accuracy',
    name: 'Accuracy Master',
    description: 'Finish a practice test with at least 95% accuracy.',
    icon: 'target',
    xp: 100,
    type: BadgeType.ACCURACY,
  },
  {
    key: 'practice_10_tests',
    name: 'Ten Tests',
    description: 'Complete 10 practice tests.',
    icon: 'check-circle',
    xp: 100,
    type: BadgeType.TESTS,
  },
  {
    key: 'practice_60_minutes',
    name: 'One Hour',
    description: 'Practice for 60 total minutes.',
    icon: 'clock',
    xp: 100,
    type: BadgeType.TIME,
  },
  {
    key: 'race_first_win',
    name: 'First Race Win',
    description: 'Win your first race.',
    icon: 'trophy',
    xp: 100,
    type: BadgeType.TESTS,
  },
];

async function main() {
  for (const badge of badges) {
    await prisma.badge.upsert({
      where: { key: badge.key },
      create: badge,
      update: badge,
    });
  }
}

main()
  .finally(async () => {
    await prisma.$disconnect();
  })
  .catch(async error => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
