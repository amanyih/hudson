import { User } from '@prisma/client';

type UserFields = {
  [K in keyof User]: boolean;
};

const createUserSelect = (): UserFields => {
  const userFields: UserFields = {
    id: true,
    email: true,
    betterAuthSubject: false,
    passwordHash: false,
    createdAt: true,
    updatedAt: true,
    googleId: false,
    provider: true,
    verified: true,
    badges: false,
    isPremium: true,
  };
  return userFields;
};

export const UserSelect = createUserSelect();
