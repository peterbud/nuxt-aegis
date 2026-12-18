# Installation

Get started with Nuxt Aegis in just a few steps.

## Requirements

- Nuxt 4.6.0 or newer, including Nuxt 5 (tested against its prerelease). The module works with Nitro v2 (`nitropack`) and Nitro v3 (`nitro`). Nuxt 3 and older Nuxt 4 releases are not supported.
- Node.js `^24.15.0 || >=26.0.0`. Node.js 25 is excluded to match Nuxt's supported range.
- A Nitro server builder. See [Server runtime](#server-runtime).

## Server runtime

Nuxt Aegis stores refresh tokens and runs its cleanup tasks through Nitro. It works with both Nitro majors and uses the one your app builds with:

| Nuxt | Nitro v2 (`nitropack`) | Nitro v3 (`nitro`) |
| --- | --- | --- |
| Nuxt 4 | Default. Nuxt installs `nitropack` for you. | Opt-in. Add `nitro` to your project's dependencies. |
| Nuxt 5 | Not tested. Nuxt lists `nitropack` as an optional peer, but Nuxt Aegis is only tested on Nuxt 5 with Nitro v3. | Default. Install `nitro`. |

Nuxt 5 does not install Nitro for you. Add it to your project, for example `pnpm add nitro`.

`nitro` and `nitropack` are optional peer dependencies of Nuxt Aegis. You only need the one your app uses.

Nuxt Aegis does not support server builders that are not based on Nitro, such as `@nuxt/vite-server`, because token storage and cleanup tasks need Nitro.

### Server plugins

The examples in this documentation register Nuxt Aegis handlers and hooks in a server plugin with `defineNitroPlugin`. Nuxt 4 with Nitro v2 auto-imports it, so the examples work as written.

On Nitro v3 and on Nuxt 5, `defineNitroPlugin` was renamed to `definePlugin` and is imported from `nitro`. Nuxt 5 does not auto-import it, so copying an example unchanged fails at startup with `defineNitroPlugin is not defined`. Change the example like this:

```typescript
// server/plugins/aegis.ts
import { definePlugin } from 'nitro'

export default definePlugin(() => {
  defineAegisHandler({
    // ... handler configuration
  })
})
```

A plain exported function also works as a server plugin on both Nitro versions:

```typescript
// server/plugins/aegis.ts
export default () => {
  defineAegisHandler({
    // ... handler configuration
  })
}
```

## Add the Module

Install Nuxt Aegis to your Nuxt application using the Nuxt CLI:

```bash
npx nuxi module add @peterbud/nuxt-aegis
```

This command will:
1. Install the `@peterbud/nuxt-aegis` package
2. Add it to your `nuxt.config.ts` modules array

## Environment Variables

Create a `.env` file in your project root and add the required environment variables:

```bash
# 'NUXT_' prefix is required for Nuxt to expose these variables to the runtime config
# 'NUXT_AEGIS' is the namespace used by nuxt-aegis module

# Required: Secret for signing JWT tokens (32+ characters recommended)
NUXT_NUXT_AEGIS_TOKEN_SECRET=your-super-secret-key-minimum-32-characters

# OAuth Provider Credentials
NUXT_NUXT_AEGIS_PROVIDERS_GOOGLE_CLIENT_ID=your-google-client-id
NUXT_NUXT_AEGIS_PROVIDERS_GOOGLE_CLIENT_SECRET=your-google-client-secret

# Optional: Encryption key for refresh token storage (32+ characters)
NUXT_NUXT_AEGIS_TOKEN_REFRESH_ENCRYPTION_KEY=your-encryption-key-minimum-32-characters
```

::: danger Never Commit Secrets
Never commit your `.env` file or any secrets to version control. Add `.env` to your `.gitignore` file.
:::

::: tip Generate Strong Secrets
Use a cryptographically secure random string generator to create your secrets. They should be at least 32 characters long.

```bash
# Generate a secure random string on macOS/Linux
openssl rand -base64 32

# Or use Node.js
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```
:::

## Next Steps

Now that you have Nuxt Aegis installed, proceed to the [Quick Start](/getting-started/quick-start) guide to configure your first authentication provider.
