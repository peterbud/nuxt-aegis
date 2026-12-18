import { defineNitroPlugin } from 'nitropack/runtime'
import { getCookie, getRequestURL } from 'h3'
import type { H3Event } from 'h3'
import type { RequestEvent } from 'nuxt/server'
import { restoreSsrAuth } from '../utils/ssrAuth'

/**
 * Nitro v2 server plugin for SSR authentication.
 * Validates the refresh token cookie and generates a short-lived access token
 * for authenticated server-side rendering without rotating the refresh token.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('request', (event: H3Event) =>
    restoreSsrAuth(event as unknown as RequestEvent, getRequestURL(event).pathname, name => getCookie(event, name)))
})
