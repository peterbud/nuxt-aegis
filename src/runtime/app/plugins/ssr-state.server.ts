import { defineNuxtPlugin, useState, useRequestEvent } from '#app'
import { filterTimeSensitiveClaims } from '../utils/tokenUtils'
import type { BaseTokenClaims } from '../../types'

export default defineNuxtPlugin({
  name: 'nuxt-aegis-ssr-state',
  async setup() {
    const event = useRequestEvent()

    // If SSR auth populated event.context.user, initialize auth state
    // Filter out time-sensitive JWT claims to prevent hydration mismatches
    const user = (event?.context as { user?: BaseTokenClaims } | undefined)?.user
    if (user) {
      useState('auth-state', () => ({
        user: filterTimeSensitiveClaims(user),
        authStatus: 'authenticated',
        isLoading: false,
        error: null,
      }))
    }
  },
})
