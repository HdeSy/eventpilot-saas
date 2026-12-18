import { describe, expect, it } from 'vitest';
import { hashReference } from './attendance';

describe('attendance ticket reference hashing', () => {
  it('produces a stable SHA-256 digest without returning the raw ticket', async () => {
    const reference = 'a'.repeat(36);
    const first = await hashReference(reference);
    const second = await hashReference(reference);
    expect(first).toBe(second);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(first).not.toBe(reference);
  });

  it('produces different digests for different ticket references', async () => {
    const first = await hashReference('a'.repeat(36));
    const second = await hashReference('b'.repeat(36));
    expect(first).not.toBe(second);
  });
});
