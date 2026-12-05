import { defineConfig } from 'vitest/config';

/**
 * Tests run in a Node environment on purpose.
 *
 * The valuable frontend logic here — the connection state machine, the narrative
 * rules, the bounded buffers, backoff — is deliberately free of DOM access
 * (`FatigueSession` takes an injectable socket and frame provider), so it can be
 * tested directly without jsdom or a fake browser. Static component checks cover
 * displayed provenance, but do not replace browser or visual regression testing.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    reporters: ['default'],
  },
});
