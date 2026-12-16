import { User } from '@prisma/client';

type UserFields = {
  [K in keyof User]: boolean;
};

const createUserSelect = (): UserFields => {
  const userFields: UserFields = {
    id: true,
    email: true,
    username: true,
    betterAuthSubject: false,
    passwordHash: false,
    createdAt: true,
    updatedAt: true,
    googleId: false,
    provider: true,
    verified: true,
    badges: false,
    isPremium: true,
    isGuest: true,
    mutedNotifications: true,
    allowGhost: true,
    tourDoneAt: true,
    twoFactor: true,
    streakRemindedOn: false,
    raceRating: true,
    ratedRaces: true,
    peakRating: true,
  };
  return userFields;
};

export const UserSelect = createUserSelect();
