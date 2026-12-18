// AEGIS_NITRO_MAJOR=3 builds the fixtures with Nitro v3 instead of the default Nitro v2
const nitroMajor = Number(process.env.AEGIS_NITRO_MAJOR)

/**
 * Shared test configuration for all E2E test fixtures
 * This disables Vite's HMR WebSocket server to prevent port conflicts
 * when multiple test servers run during E2E testing.
 */
export const testViteConfig = {
  ...(nitroMajor === 2 || nitroMajor === 3 ? { _nitroMajor: nitroMajor } : {}),
  vite: {
    server: {
      hmr: false,
      ws: false,
    },
  },
} as const
