import { createHash, createPublicKey, randomBytes } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { SignJWT, errors, jwtVerify } from 'jose';
import type { TokenService } from '../application/ports.ts';

const algorithm = 'ES256';
const issuer = 'mcalendar';
const audience = 'mcalendar-api';

// O-16
export function createTokenService(privateKey: KeyObject, accessTokenMinutes: number): TokenService {
  const publicKey = createPublicKey(privateKey);
  return {
    issueAccessToken({ userId, loginId }, currentAt) {
      const issuedAt = Math.floor(Temporal.Instant.from(currentAt).epochMilliseconds / 1000);
      return new SignJWT({ loginId })
        .setProtectedHeader({ alg: algorithm })
        .setSubject(String(userId))
        .setIssuer(issuer)
        .setAudience(audience)
        .setIssuedAt(issuedAt)
        .setExpirationTime(issuedAt + accessTokenMinutes * 60)
        .sign(privateKey);
    },
    async verifyAccessToken(accessToken, currentAt) {
      try {
        const { payload } = await jwtVerify<{ loginId: number }>(accessToken, publicKey, {
          algorithms: [algorithm],
          issuer,
          audience,
          // jose는 Date만 받는다. 현재 시각을 읽는 것이 아니라 시계의 값을 바꾼다.
          currentDate: new Date(currentAt),
        });
        return { userId: Number(payload.sub), loginId: payload.loginId };
      } catch (error) {
        if (error instanceof errors.JOSEError) return undefined;
        throw error;
      }
    },
    createRefreshToken: () => randomBytes(32).toString('base64url'),
    hashRefreshToken: (refreshToken) => createHash('sha256').update(refreshToken).digest('hex'),
  };
}
