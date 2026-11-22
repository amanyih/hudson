import { UserSelect } from '../../user/dto/user.response.dto';

type AuthenticatedUser = { [K in keyof typeof UserSelect]?: unknown } & {
  id: string;
  email: string;
};

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}
