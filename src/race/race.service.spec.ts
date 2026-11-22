import { RaceService } from './race.service';

describe('RaceService', () => {
  it('ranks racers by wins, completed races, then user id', async () => {
    const prisma = {
      user: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'b-user',
            UserData: { displayName: 'B', avatar: '' },
            RaceResult: [{ isWinner: true, completionTime: 1000 }],
          },
          {
            id: 'a-user',
            UserData: { displayName: 'A', avatar: '' },
            RaceResult: [
              { isWinner: true, completionTime: 1000 },
              { isWinner: false, completionTime: 1200 },
            ],
          },
          {
            id: 'c-user',
            UserData: { displayName: 'C', avatar: '' },
            RaceResult: [{ isWinner: false, completionTime: 1000 }],
          },
        ]),
      },
    };
    const service = new RaceService(prisma as never, {} as never, {} as never);

    await expect(service.getRaceLeaderboard()).resolves.toEqual([
      {
        userId: 'a-user',
        displayName: 'A',
        avatar: '',
        wins: 1,
        completedRaces: 2,
        rank: 1,
      },
      {
        userId: 'b-user',
        displayName: 'B',
        avatar: '',
        wins: 1,
        completedRaces: 1,
        rank: 2,
      },
      {
        userId: 'c-user',
        displayName: 'C',
        avatar: '',
        wins: 0,
        completedRaces: 1,
        rank: 3,
      },
    ]);
  });
});
