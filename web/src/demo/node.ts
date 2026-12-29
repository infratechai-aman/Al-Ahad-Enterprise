// Stands in for the few parts of Node that the shop's code uses, in the browser demo only.
export const randomUUID = () => crypto.randomUUID()
export const randomBytes = (size: number) => ({
  toString: () => Array.from(crypto.getRandomValues(new Uint8Array(size)), byte => byte.toString(16).padStart(2, '0')).join(''),
})
/** The demo has no sign-in, so a password typed under Team is dropped here and random text is stored instead. */
export const scrypt = (_password: string, _salt: string, size: number, _options: unknown,
  done: (error: null, key: { toString(): string }) => void) => done(null, randomBytes(size))

function unavailable(): never { throw new Error('Not part of the demo') }
export { unavailable as createHash, unavailable as timingSafeEqual, unavailable as isIP }
