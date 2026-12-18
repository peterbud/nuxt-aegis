import { useRuntimeConfig } from 'nuxt/server'
import type { RequestEvent } from 'nuxt/server'
import { hashRefreshToken, getRefreshTokenData } from './refreshToken'
import { generateToken } from './jwt'
import type { BaseTokenClaims, TokenConfig, CookieConfig, TokenRefreshConfig } from '../../types'
import { createLogger } from './logger'

const logger = createLogger('SSR:Auth')

/**
 * Restores SSR authentication from the refresh token cookie.
 * Shared by the Nitro v2 and Nitro v3 plugins, which only differ in how they
 * read the request path and cookies from their own event type.
 */
export async function restoreSsrAuth(
  event: Pick<RequestEvent, 'context'>,
  pathname: string,
  readCookie: (name: string) => string | undefined,
): Promise<void> {
  const config = useRuntimeConfig()
  const authPath = config.public.nuxtAegis?.authPath || '/auth'
  const authBase = authPath.replace(/\/+$/, '')

  // Skip SSR auth for:
  // 1. Auth routes (handled by their own endpoints)
  // 2. Static assets (_nuxt, favicon, etc.)
  // 3. API routes (should use Bearer tokens)
  if (
    pathname === authBase
    || pathname.startsWith(`${authBase}/`)
    || pathname.startsWith('/_nuxt/')
    || pathname.startsWith('/api/')
    || pathname.includes('/favicon.ico')
    || pathname.includes('/__')
  ) {
    return
  }

  // Only run if SSR authentication is enabled
  if (!config.public.nuxtAegis?.enableSSR) {
    return
  }

  // Skip if user already authenticated by auth middleware
  if (event.context.user) {
    logger.debug('SSR auth skipped: user already authenticated in context')
    return
  }

  logger.debug('Restoring SSR authentication for URL:', pathname)

  const startTime = performance.now()

  const cookieConfig = config.nuxtAegis?.tokenRefresh?.cookie as CookieConfig | undefined
  const tokenConfig = config.nuxtAegis?.token as TokenConfig | undefined
  const tokenRefreshConfig = config.nuxtAegis?.tokenRefresh as TokenRefreshConfig | undefined

  if (!tokenConfig?.secret) {
    logger.debug('SSR auth skipped: token secret not configured')
    return
  }

  // Get refresh token from cookie
  const cookieName = cookieConfig?.cookieName || 'nuxt-aegis-refresh'
  const refreshToken = readCookie(cookieName)

  if (!refreshToken) {
    logger.debug('SSR auth skipped: no refresh token cookie found')
    return
  }

  try {
    // Hash and validate refresh token
    const hashedToken = hashRefreshToken(refreshToken)
    const storedRefreshToken = await getRefreshTokenData(hashedToken)

    // Validate token exists, not revoked, and not expired
    const isRevoked = storedRefreshToken?.isRevoked || false
    const isExpired = storedRefreshToken?.expiresAt ? (Date.now() > storedRefreshToken.expiresAt) : true

    if (!storedRefreshToken || isRevoked || isExpired) {
      logger.debug('SSR auth skipped: refresh token invalid, revoked, or expired')
      return
    }

    // Build user payload from stored data
    const providerUserInfo = storedRefreshToken.providerUserInfo
    const provider = storedRefreshToken.provider

    const userPayload: BaseTokenClaims = {
      sub: String(providerUserInfo.sub || providerUserInfo.email || providerUserInfo.id || ''),
      email: providerUserInfo.email as string | undefined,
      name: providerUserInfo.name as string | undefined,
      picture: providerUserInfo.picture as string | undefined,
      provider,
    }

    // Use stored custom claims from initial authentication
    // This ensures custom claims are consistent and works for both runtime config and route handler custom claims
    const customClaims: Record<string, unknown> = storedRefreshToken.customClaims || {}

    // Generate short-lived access token for SSR
    const ssrTokenExpiry = tokenRefreshConfig?.ssrTokenExpiry || '5m'
    const ssrAccessToken = await generateToken(
      userPayload,
      {
        ...tokenConfig,
        expiresIn: ssrTokenExpiry,
      },
      customClaims,
    )

    // Store in event context
    event.context.ssrAccessToken = ssrAccessToken
    event.context.user = userPayload

    const duration = Math.round(performance.now() - startTime)
    logger.debug(`SSR auth completed in ${duration}ms for user: ${userPayload.email}`)
  }
  catch (error) {
    // Silent failure - allows unauthenticated SSR
    logger.error('SSR auth failed:', error)
  }
}
