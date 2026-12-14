import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const maxBytes = 1024;

export function isValidPassword(password: string): boolean {
  return (
    password.trim().length > 0 &&
    Buffer.byteLength(password) <= maxBytes &&
    !/[\r\n]/.test(password)
  );
}

export function createPasswordVerifier(expected: string) {
  if (!isValidPassword(expected)) {
    throw new Error("Invalid server.password");
  }

  // Per-instance key makes comparison constant-time even when input lengths differ.
  const hmacKey = randomBytes(32);
  const expectedDigest = createHmac("sha256", hmacKey).update(expected).digest();

  // Track failed attempts in a rolling 1-minute window.
  let attempts: { address: string; time: number }[] = [];

  return async (
    password: string,
    address: string,
  ): Promise<"rate_limited" | "invalid" | "valid"> => {
    const now = Date.now();
    attempts = attempts.filter(({ time }) => now - time < 60_000);
    if (attempts.length >= 30 || attempts.filter((a) => a.address === address).length >= 5) {
      return "rate_limited";
    }

    if (!password || Buffer.byteLength(password) > maxBytes) {
      attempts.push({ address, time: now });
      return "invalid";
    }

    const candidateDigest = createHmac("sha256", hmacKey).update(password).digest();
    if (!timingSafeEqual(expectedDigest, candidateDigest)) {
      attempts.push({ address, time: now });
      return "invalid";
    }

    return "valid";
  };
}
