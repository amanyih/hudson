import { BadgeType } from '@prisma/client';

/** Everything badge rules can look at, derived from stored results. */
export type Totals = {
  bestWpm: number;
  bestBurst: number;
  tests: number;
  timeSpentMs: number;
  accurate95: number;
  accurate98: number;
  /** 100% accuracy on a test of at least 100 characters. */
  flawless: number;
  consistent90: number;
  consistent95: number;
  longTimed: number;
  longWords: number;
  punctuationTests: number;
  numberTests: number;
  amharicTests: number;
  languages: number;
  activeDays: number;
  longestStreak: number;
  racesCompleted: number;
  raceWins: number;
  podiums: number;
  bestRaceWpm: number;
  friends: number;
  /** 1 once the account's email is verified. */
  verified: number;
  /** 1 while two-factor sign-in is on. */
  twoFactor: number;
};

/** A badge is earned once one total reaches a target. */
export type Goal = { metric: keyof Totals; target: number };

const atLeast = (metric: keyof Totals, target: number): Goal => ({
  metric,
  target,
});

type Definition = {
  key: string;
  name: string;
  description: string;
  icon: string;
  xp: number;
  type: BadgeType;
  goal: Goal;
};

export const earned = (badge: Pick<Definition, 'goal'>, t: Totals) =>
  t[badge.goal.metric] >= badge.goal.target;

/** How far along a badge is, e.g. 42 of 50 tests. */
export const progressToward = (badge: Pick<Definition, 'goal'>, t: Totals) => ({
  current: Math.min(t[badge.goal.metric], badge.goal.target),
  target: badge.goal.target,
});

const speed = (
  wpm: number,
  name: string,
  icon: string,
  xp: number,
  key = `practice_${wpm}_wpm`,
): Definition => ({
  key,
  name,
  description: `Reach ${wpm} WPM on a practice test.`,
  icon,
  xp,
  type: BadgeType.WPM,
  goal: atLeast('bestWpm', wpm),
});

const count = (
  key: string,
  name: string,
  description: string,
  icon: string,
  xp: number,
  type: BadgeType,
  goal: Goal,
): Definition => ({ key, name, description, icon, xp, type, goal });

const HOUR = 60 * 60 * 1000;

/**
 * Source of truth for badges. Keys are stable (they're stored against users);
 * names, descriptions and XP can change and are re-synced on boot.
 */
export const BADGE_DEFINITIONS: Definition[] = [
  // Speed
  speed(30, 'Rolling', 'gauge', 25),
  speed(40, 'Cruising', 'gauge', 50),
  speed(50, '50 WPM', 'gauge', 100),
  speed(60, 'Highway Speed', 'gauge', 125),
  speed(70, 'Overtaker', 'zap', 150),
  speed(80, 'Fast Lane', 'zap', 175),
  speed(90, 'Redline', 'zap', 200),
  speed(100, 'Century', 'zap', 250),
  speed(120, 'Afterburner', 'rocket', 350),
  speed(140, 'Supersonic', 'rocket', 500),
  speed(160, 'Lightspeed', 'rocket', 750),
  count(
    'burst_150',
    'Nitro',
    'Type a single word at 150 WPM or faster.',
    'flame',
    100,
    BadgeType.WPM,
    atLeast('bestBurst', 150),
  ),

  // Accuracy & control
  count(
    'practice_95_accuracy',
    'Accuracy Master',
    'Finish a practice test with at least 95% accuracy.',
    'target',
    100,
    BadgeType.ACCURACY,
    atLeast('accurate95', 1),
  ),
  count(
    'accuracy_98',
    'Sharpshooter',
    'Finish a practice test with at least 98% accuracy.',
    'target',
    150,
    BadgeType.ACCURACY,
    atLeast('accurate98', 1),
  ),
  count(
    'accuracy_100',
    'Flawless',
    'Finish a test of 100+ characters without a single mistake.',
    'sparkles',
    250,
    BadgeType.ACCURACY,
    atLeast('flawless', 1),
  ),
  count(
    'accuracy_95_x25',
    'Steady Hands',
    'Finish 25 tests with at least 95% accuracy.',
    'target',
    300,
    BadgeType.ACCURACY,
    atLeast('accurate95', 25),
  ),
  count(
    'consistency_90',
    'Metronome',
    'Keep 90% consistency through a test.',
    'activity',
    150,
    BadgeType.ACCURACY,
    atLeast('consistent90', 1),
  ),
  count(
    'consistency_95',
    'Cruise Control',
    'Keep 95% consistency through a test.',
    'activity',
    250,
    BadgeType.ACCURACY,
    atLeast('consistent95', 1),
  ),

  // Volume
  count(
    'practice_1_test',
    'First Lap',
    'Complete your first practice test.',
    'flag',
    25,
    BadgeType.TESTS,
    atLeast('tests', 1),
  ),
  count(
    'practice_10_tests',
    'Ten Tests',
    'Complete 10 practice tests.',
    'check-circle',
    100,
    BadgeType.TESTS,
    atLeast('tests', 10),
  ),
  count(
    'practice_50_tests',
    'Regular',
    'Complete 50 practice tests.',
    'check-circle',
    150,
    BadgeType.TESTS,
    atLeast('tests', 50),
  ),
  count(
    'practice_100_tests',
    'Centurion',
    'Complete 100 practice tests.',
    'medal',
    250,
    BadgeType.TESTS,
    atLeast('tests', 100),
  ),
  count(
    'practice_250_tests',
    'Road Warrior',
    'Complete 250 practice tests.',
    'medal',
    400,
    BadgeType.TESTS,
    atLeast('tests', 250),
  ),
  count(
    'practice_500_tests',
    'Iron Fingers',
    'Complete 500 practice tests.',
    'medal',
    600,
    BadgeType.TESTS,
    atLeast('tests', 500),
  ),
  count(
    'practice_1000_tests',
    'Thousand Laps',
    'Complete 1,000 practice tests.',
    'crown',
    1000,
    BadgeType.TESTS,
    atLeast('tests', 1000),
  ),

  // Time at the keyboard
  count(
    'practice_10_minutes',
    'Warmed Up',
    'Practice for 10 minutes in total.',
    'clock',
    25,
    BadgeType.TIME,
    atLeast('timeSpentMs', HOUR / 6),
  ),
  count(
    'practice_60_minutes',
    'One Hour',
    'Practice for 60 minutes in total.',
    'clock',
    100,
    BadgeType.TIME,
    atLeast('timeSpentMs', HOUR),
  ),
  count(
    'practice_5_hours',
    'Long Haul',
    'Practice for 5 hours in total.',
    'clock',
    250,
    BadgeType.TIME,
    atLeast('timeSpentMs', 5 * HOUR),
  ),
  count(
    'practice_24_hours',
    'Day One',
    'Practice for 24 hours in total.',
    'infinity',
    750,
    BadgeType.TIME,
    atLeast('timeSpentMs', 24 * HOUR),
  ),
  count(
    'endurance_120s',
    'Endurance',
    'Finish a 120-second test.',
    'timer',
    75,
    BadgeType.TIME,
    atLeast('longTimed', 1),
  ),
  count(
    'endurance_100_words',
    'Distance Runner',
    'Finish a 100-word test.',
    'route',
    75,
    BadgeType.TIME,
    atLeast('longWords', 1),
  ),

  // Habits
  count(
    'streak_3',
    'On a Roll',
    'Practice three days in a row.',
    'calendar',
    75,
    BadgeType.STREAK,
    atLeast('longestStreak', 3),
  ),
  count(
    'streak_7',
    'Week Streak',
    'Practice seven days in a row.',
    'calendar',
    200,
    BadgeType.STREAK,
    atLeast('longestStreak', 7),
  ),
  count(
    'streak_30',
    'Unstoppable',
    'Practice 30 days in a row.',
    'flame',
    750,
    BadgeType.STREAK,
    atLeast('longestStreak', 30),
  ),
  count(
    'days_10',
    'Familiar Face',
    'Practice on 10 different days.',
    'calendar',
    100,
    BadgeType.STREAK,
    atLeast('activeDays', 10),
  ),
  count(
    'days_50',
    'Fixture',
    'Practice on 50 different days.',
    'calendar',
    400,
    BadgeType.STREAK,
    atLeast('activeDays', 50),
  ),

  // Variety
  count(
    'punctuation_10',
    'Punctuated',
    'Finish 10 tests with punctuation on.',
    'quote',
    75,
    BadgeType.SKILL,
    atLeast('punctuationTests', 10),
  ),
  count(
    'numbers_10',
    'Number Cruncher',
    'Finish 10 tests with numbers on.',
    'hash',
    75,
    BadgeType.SKILL,
    atLeast('numberTests', 10),
  ),
  count(
    'amharic_first',
    'ሰላም',
    'Finish a practice test in Amharic.',
    'languages',
    50,
    BadgeType.SKILL,
    atLeast('amharicTests', 1),
  ),
  count(
    'amharic_25',
    'Fidel Fluent',
    'Finish 25 practice tests in Amharic.',
    'languages',
    200,
    BadgeType.SKILL,
    atLeast('amharicTests', 25),
  ),
  count(
    'bilingual',
    'Bilingual',
    'Practice in two different languages.',
    'languages',
    100,
    BadgeType.SKILL,
    atLeast('languages', 2),
  ),

  // Racing
  count(
    'race_first_finish',
    'Green Flag',
    'Finish your first race.',
    'flag',
    50,
    BadgeType.RACE,
    atLeast('racesCompleted', 1),
  ),
  count(
    'race_10_finishes',
    'Grid Regular',
    'Finish 10 races.',
    'flag',
    150,
    BadgeType.RACE,
    atLeast('racesCompleted', 10),
  ),
  count(
    'race_50_finishes',
    'Veteran',
    'Finish 50 races.',
    'medal',
    400,
    BadgeType.RACE,
    atLeast('racesCompleted', 50),
  ),
  count(
    'race_100_finishes',
    'Hall of Fame',
    'Finish 100 races.',
    'crown',
    750,
    BadgeType.RACE,
    atLeast('racesCompleted', 100),
  ),
  count(
    'race_first_win',
    'First Race Win',
    'Win your first race.',
    'trophy',
    100,
    BadgeType.RACE,
    atLeast('raceWins', 1),
  ),
  count(
    'race_5_wins',
    'Champion',
    'Win 5 races.',
    'crown',
    300,
    BadgeType.RACE,
    atLeast('raceWins', 5),
  ),
  count(
    'race_25_wins',
    'Dynasty',
    'Win 25 races.',
    'crown',
    600,
    BadgeType.RACE,
    atLeast('raceWins', 25),
  ),
  count(
    'race_10_podiums',
    'Podium Regular',
    'Finish in the top three 10 times.',
    'award',
    200,
    BadgeType.RACE,
    atLeast('podiums', 10),
  ),
  count(
    'race_100_wpm',
    'Race Pace',
    'Finish a race at 100 WPM or faster.',
    'zap',
    250,
    BadgeType.RACE,
    atLeast('bestRaceWpm', 100),
  ),

  // Friends
  count(
    'friends_1',
    'Pit Crew',
    'Make your first friend.',
    'users',
    50,
    BadgeType.SOCIAL,
    atLeast('friends', 1),
  ),
  count(
    'email_verified',
    'Verified',
    'Verify your email address.',
    'check-circle',
    100,
    BadgeType.SOCIAL,
    atLeast('verified', 1),
  ),
  count(
    'two_factor',
    'Locked In',
    'Turn on two-factor sign-in with an authenticator app.',
    'shield',
    150,
    BadgeType.SOCIAL,
    atLeast('twoFactor', 1),
  ),
  count(
    'friends_10',
    'Full Garage',
    'Have 10 friends.',
    'users',
    200,
    BadgeType.SOCIAL,
    atLeast('friends', 10),
  ),
];

/** What gets stored in the Badge table (rules stay in code). */
export const BADGES = BADGE_DEFINITIONS.map(
  ({ key, name, description, icon, xp, type }) => ({
    key,
    name,
    description,
    icon,
    xp,
    type,
  }),
);
