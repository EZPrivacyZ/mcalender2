import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { ScryptOptions } from 'node:crypto';
import { promisify } from 'node:util';
import type { PasswordHasher } from '../application/ports.ts';

const scryptAsync = promisify<string, Buffer, number, ScryptOptions, Buffer>(scrypt);
const cost = { N: 32768, r: 8, p: 3 };
const keyBytes = 32;
// 기본 maxmem으로는 N=32768을 계산할 수 없다.
const maxmem = 64 * 1024 * 1024;

const format = (salt: Buffer, key: Buffer) =>
  ['scrypt', cost.N, cost.r, cost.p, salt.toString('base64'), key.toString('base64')].join('$');
const unknownUserHash = format(Buffer.alloc(16), Buffer.alloc(keyBytes));

// O-07
export function createPasswordHasher(): PasswordHasher {
  return {
    async hash(password) {
      const salt = randomBytes(16);
      return format(salt, await scryptAsync(password, salt, keyBytes, { ...cost, maxmem }));
    },
    async verify(password, passwordHash) {
      const [, N, r, p, salt, key] = (passwordHash ?? unknownUserHash).split('$');
      const options = { N: Number(N), r: Number(r), p: Number(p), maxmem };
      const actual = await scryptAsync(password, Buffer.from(salt!, 'base64'), keyBytes, options);
      return timingSafeEqual(actual, Buffer.from(key!, 'base64')) && passwordHash !== undefined;
    },
  };
}
