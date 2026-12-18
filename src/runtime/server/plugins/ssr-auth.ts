import { definePlugin } from 'nitro'
import { getCookie, getRequestURL } from 'nuxt/server'
import type { RequestEvent } from 'nuxt/server'
import { restoreSsrAuth } from '../utils/ssrAuth'

/**
 * Nitro v3 server plugin for SSR authentication.
 * Validates the refresh token cookie and generates a short-lived access token
 * for authenticated server-side rendering without rotating the refresh token.
 */
export default definePlugin((nitroApp) => {
  // Nitro types the hook event as the bare HTTPEvent, but it is the full request event
  nitroApp.hooks.hook('request', (httpEvent) => {
    const event = httpEvent as RequestEvent
    return restoreSsrAuth(event, getRequestURL(event).pathname, name => getCookie(event, name))
  })
})
