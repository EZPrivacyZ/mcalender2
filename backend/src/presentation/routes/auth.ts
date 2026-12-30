import { Router } from 'express';
import type { Request, RequestHandler, Response } from 'express';
import { z } from 'zod';
import type { AuthUseCases } from '../../application/authUseCases.ts';
import { AppError } from '../../application/errors.ts';
import type { AccessToken } from '../../application/types.ts';
import { emailInput, nameInput, parseInput, passwordInput } from '../input.ts';

type Options = { allowedOrigins: string[]; refreshTokenDays: number; cookieSecure: boolean };

const displayNameProblem = '표시 이름을 1~20자로 입력하세요.';

// D-11, O-06
const signUpInput = z.object({
  email: emailInput,
  displayName: nameInput(displayNameProblem),
  password: passwordInput,
});

// 로그인은 가입 규칙을 검사하지 않고, 어떤 값이든 맞지 않으면 같은 문구로 답한다.
const logInInput = z.object({
  email: z.string().trim().toLowerCase().catch(''),
  password: passwordInput,
});

export function createAuthRouter(
  useCases: AuthUseCases,
  { allowedOrigins, refreshTokenDays, cookieSecure }: Options,
): Router {
  // O-09: 쿠키를 쓰는 API에만 건다.
  const requireOrigin: RequestHandler = (req, _res, next) => {
    if (!allowedOrigins.includes(req.headers.origin ?? '')) {
      throw new AppError('forbidden', '허용하지 않은 주소에서 보낸 요청입니다.');
    }
    next();
  };
  // O-08. maxAge 0은 쿠키를 지운다.
  const setCookie = (res: Response, value: string, maxAge: number) => {
    res.cookie('refreshToken', value, {
      httpOnly: true,
      sameSite: 'lax',
      secure: cookieSecure,
      path: '/api/auth',
      maxAge,
    });
  };
  const readCookie = (req: Request) => /(?:^|;\s*)refreshToken=([^;]*)/.exec(req.headers.cookie ?? '')?.[1];
  const cookieMaxAge = refreshTokenDays * 86_400_000;

  const router = Router();

  router.post('/signup', async (req, res) => {
    await useCases.signUp(parseInput(signUpInput, req.body));
    res.status(204).end();
  });

  router.post('/login', requireOrigin, async (req, res) => {
    const { accessToken, refreshToken } = await useCases.logIn(parseInput(logInInput, req.body));
    setCookie(res, refreshToken, cookieMaxAge);
    res.json({ accessToken } satisfies AccessToken);
  });

  router.post('/refresh', requireOrigin, async (req, res) => {
    const { accessToken, refreshToken } = await useCases.refresh(readCookie(req));
    if (refreshToken !== undefined) setCookie(res, refreshToken, cookieMaxAge);
    res.json({ accessToken } satisfies AccessToken);
  });

  router.post('/logout', requireOrigin, async (req, res) => {
    await useCases.logOut(readCookie(req));
    setCookie(res, '', 0);
    res.status(204).end();
  });

  return router;
}
