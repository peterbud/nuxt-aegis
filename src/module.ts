import {
  addImports,
  addNitroPlugin,
  addPlugin,
  addRouteMiddleware,
  addServerHandler,
  addServerImports,
  addTypeTemplate,
  createResolver,
  defineNuxtModule,
  extendPages,
  findPath,
  getNitroVersion,
  hasNuxtCompatibility,
  resolveServerVariant,
  updateRuntimeConfig,
  useLogger,
} from '@nuxt/kit'
import type { ModuleOptions } from './runtime/types'
import { defu } from 'defu'
import { declareSecretSchemas } from './secretSchemas'

export default defineNuxtModule<ModuleOptions>({
  meta: {
    name: 'nuxt-aegis',
    configKey: 'nuxtAegis',
    compatibility: {
      nuxt: '^4.6.0 || ^5.0.0-0',
    },
  },
  // Default configuration options of the Nuxt module
  defaults: {
    devtools: true,
    token: {
      secret: '', // Must be provided by user or generated
      expiresIn: '1h', // Access token expiry
      algorithm: 'HS256',
      issuer: 'nuxt-aegis',
      audience: '',
    },
    tokenRefresh: {
      enabled: true,
      automaticRefresh: true,
      rotationEnabled: true, // Enable refresh token rotation by default for security
      cookie: {
        cookieName: 'nuxt-aegis-refresh',
        maxAge: 60 * 60 * 24 * 7, // 7 days
        secure: true,
        sameSite: 'lax',
        httpOnly: true,
        path: '/',
      },
      encryption: {
        enabled: false, // SC-16: Encryption disabled by default
        algorithm: 'aes-256-gcm', // SC-17: Default encryption algorithm
      },
      storage: {
        driver: 'fs', // RS-10: Default to filesystem storage
        prefix: 'refresh:',
        base: './.data/refresh-tokens',
      },
      ssrTokenExpiry: '5m', // SSR token expiry (short-lived)
    },
    authCode: {
      expiresIn: 60, // CS-4, CF-9: Authorization code expiry in seconds (default 60s)
    },
    oauthTransaction: {
      driver: 'memory',
      capacity: 10_000,
      trustProxy: false,
    },
    redirect: {
      logout: '/',
      success: '/',
      error: '/',
    },
    clientMiddleware: {
      enabled: false,
      global: false,
      redirectTo: '/login',
      loggedOutRedirectTo: '/',
      publicRoutes: [],
    },
    endpoints: {
      authPath: '/auth',
      loginPath: '/auth',
      callbackPath: '/auth/callback',
      logoutPath: '/auth/logout',
      refreshPath: '/auth/refresh',
      userInfoPath: '/api/user/me',
    },
    logging: {
      level: 'info',
      security: false,
    },
    impersonation: {
      enabled: false,
      tokenExpiration: 900,
      originalUserLookupClaim: 'sub',
    },
  },
  async setup(options, nuxt) {
    // Runtime config schemas are supported from Nuxt 4.7; older versions keep the plain '' defaults
    const supportsSchemas = await hasNuxtCompatibility({ nuxt: '>=4.7.0' })

    // Runtime Config
    options.enableSSR = options.enableSSR ?? (nuxt.options.ssr === true ? true : false)
    updateRuntimeConfig({
      public: {
        nuxtAegis: {
          authPath: options.endpoints?.authPath || '/auth',
          loginPath: options.endpoints?.loginPath || options.endpoints?.authPath || '/auth',
          callbackPath: options.endpoints?.callbackPath || '/auth/callback',
          logoutPath: options.endpoints?.logoutPath || '/auth/logout',
          refreshPath: options.endpoints?.refreshPath || '/auth/refresh',
          userInfoPath: options.endpoints?.userInfoPath || '/api/user/me',
          // Copies only: nothing may be shared with the private config (encryption key, storage, cookie)
          redirect: { ...options.redirect },
          tokenRefresh: { automaticRefresh: options.tokenRefresh?.automaticRefresh ?? true },
          clientMiddleware: options.clientMiddleware && {
            ...options.clientMiddleware,
            publicRoutes: [...(options.clientMiddleware.publicRoutes || [])],
          },
          logging: { ...options.logging },
          enableSSR: options.enableSSR,
        },
      },
      nuxtAegis: supportsSchemas ? declareSecretSchemas(options) : options,
    })

    const runtimeConfig = nuxt.options.runtimeConfig

    // Get logger for validation warnings/errors
    const logger = useLogger('nuxt-aegis')

    // Validate SSR configuration
    if (options.enableSSR && nuxt.options.ssr === false) {
      logger.warn(
        'nuxtAegis.enableSSR is true but Nuxt SSR is disabled. '
        + 'SSR authentication will not work. Set ssr: true in nuxt.config.ts or disable enableSSR.',
      )
    }

    if (options.oauthTransaction?.driver !== 'memory') {
      throw new Error('OAuth transactions support only single-process memory storage')
    }
    if (!Number.isSafeInteger(options.oauthTransaction.capacity) || options.oauthTransaction.capacity! < 1) {
      throw new Error('OAuth transaction capacity must be a positive integer')
    }

    const resolver = createResolver(import.meta.url)

    // SC-19: Validate encryption configuration
    // The key is normally injected at runtime through an environment variable, so it is legitimately
    // absent at build time. On Nuxt >= 4.7 the runtime config schema reports a missing key at startup;
    // on older versions only warn in dev, where the runtime environment is the local one.
    if (options.tokenRefresh?.encryption?.enabled) {
      const encryptionKey = options.tokenRefresh.encryption.key

      if (!supportsSchemas && nuxt.options.dev && !encryptionKey && nuxt.options._prepare !== true) {
        logger.warn(
          '[Nuxt Aegis] Encryption is enabled but no encryption key is configured. '
          + 'The application will fail at runtime if encryption is attempted. '
          + 'Please set tokenRefresh.encryption.key in nuxt.config.ts or in the appropriate environment variable.',
        )
      }
    }

    addPlugin(resolver.resolve('./runtime/app/plugins/api.client'))

    // CL-1: Client imports - useAuth composable
    addImports([
      {
        name: 'useAuth',
        from: resolver.resolve('./runtime/app/composables/useAuth'),
      },
      {
        name: 'useAegisFetch',
        from: resolver.resolve('./runtime/app/composables/useAegisFetch'),
      },
    ])

    // Register call-site keys explicitly: Nuxt's factory scanner skips module runtime composables.
    nuxt.options.optimization.keyedComposables.push({
      name: 'useAegisFetch',
      source: resolver.resolve('./runtime/app/composables/useAegisFetch'),
      argumentLength: 3,
    }, {
      name: 'useAegisFetch',
      source: resolver.resolve('./runtime/app/index'),
      argumentLength: 3,
    })

    extendPages((pages) => {
      pages.push({
        name: 'Callback',
        path: `${runtimeConfig.nuxtAegis?.endpoints?.callbackPath}` || `${runtimeConfig.public.nuxtAegis.authPath}/callback`,
        file: resolver.resolve('./runtime/app/pages/AuthCallback.vue'),
      })
    })

    // Server imports - only expose public API utilities
    addServerImports([
      { name: 'defineOAuthGoogleEventHandler', from: resolver.resolve('./runtime/server/providers/google') },
      { name: 'defineOAuthGithubEventHandler', from: resolver.resolve('./runtime/server/providers/github') },
      { name: 'defineOAuthAuth0EventHandler', from: resolver.resolve('./runtime/server/providers/auth0') },
      { name: 'defineOAuthMockEventHandler', from: resolver.resolve('./runtime/server/providers/mock') },
      // Authentication utilities (from auth.ts)
      { name: 'requireAuth', from: resolver.resolve('./runtime/server/utils/auth') },
      { name: 'getAuthUser', from: resolver.resolve('./runtime/server/utils/auth') },
      { name: 'generateAuthTokens', from: resolver.resolve('./runtime/server/utils/auth') },

      // Refresh token management utilities (from refreshToken.ts)
      { name: 'revokeRefreshToken', from: resolver.resolve('./runtime/server/utils/refreshToken') },
      { name: 'deleteUserRefreshTokens', from: resolver.resolve('./runtime/server/utils/refreshToken') },
      { name: 'hashRefreshToken', from: resolver.resolve('./runtime/server/utils/refreshToken') },

      // Claims recomputation utilities (from recomputeClaims.ts)
      { name: 'recomputeCustomClaims', from: resolver.resolve('./runtime/server/utils/recomputeClaims') },

      // Cookie utilities (from cookies.ts)
      { name: 'setRefreshTokenCookie', from: resolver.resolve('./runtime/server/utils/cookies') },

      // Handler utilities (from handler.ts)
      { name: 'defineAegisHandler', from: resolver.resolve('./runtime/server/utils/handler') },
      { name: 'useAegisHandler', from: resolver.resolve('./runtime/server/utils/handler') },
    ])

    // EP-15, EP-16, EP-17, EP-18: User info endpoint
    addServerHandler({
      route: runtimeConfig.public.nuxtAegis.userInfoPath,
      handler: resolver.resolve('./runtime/server/routes/me.get'),
      method: 'get',
    })

    // EP-11, EP-12, EP-13: Logout endpoint

    addServerHandler({
      route: runtimeConfig.public.nuxtAegis.logoutPath,
      handler: resolver.resolve('./runtime/server/routes/logout.post'),
      method: 'post',
    })

    // EP-10, EP-11, EP-12, EP-13, EP-14, EP-15, EP-16, EP-17, EP-18: Token exchange endpoint
    // Exchanges authorization CODE for JWT access token and refresh token
    // CL-22: Called by AuthCallback.vue to complete CODE-based authentication flow
    addServerHandler({
      route: `${runtimeConfig.public.nuxtAegis.authPath}/token`,
      handler: resolver.resolve('./runtime/server/routes/token.post'),
      method: 'post',
    })

    // EP-19, EP-20, EP-21: Token refresh endpoint
    addServerHandler({
      route: runtimeConfig.public.nuxtAegis.refreshPath,
      handler: resolver.resolve('./runtime/server/routes/refresh.post'),
      method: 'post',
    })

    // Claims update endpoint
    addServerHandler({
      route: `${runtimeConfig.public.nuxtAegis.authPath}/update-claims`,
      handler: resolver.resolve('./runtime/server/routes/update-claims.post'),
      method: 'post',
    })

    // Impersonation endpoints (if enabled)
    if (options.impersonation?.enabled) {
      addServerHandler({
        route: `${runtimeConfig.public.nuxtAegis.authPath}/impersonate`,
        handler: resolver.resolve('./runtime/server/routes/impersonate.post'),
        method: 'post',
      })

      addServerHandler({
        route: `${runtimeConfig.public.nuxtAegis.authPath}/unimpersonate`,
        handler: resolver.resolve('./runtime/server/routes/unimpersonate.post'),
        method: 'post',
      })
    }

    // Password provider endpoints
    if (options.providers?.password) {
      const passwordRoutes = [
        { path: 'password/register', file: 'register.post', method: 'post' as const },
        { path: 'password/register-verify', file: 'register-verify.get', method: 'get' as const },
        { path: 'password/login', file: 'login.post', method: 'post' as const },
        { path: 'password/login-verify', file: 'login-verify.get', method: 'get' as const },
        { path: 'password/reset-request', file: 'reset-request.post', method: 'post' as const },
        { path: 'password/reset-verify', file: 'reset-verify.get', method: 'get' as const },
        { path: 'password/reset-complete', file: 'reset-complete.post', method: 'post' as const },
        { path: 'password/change', file: 'change.post', method: 'post' as const },
      ]

      for (const route of passwordRoutes) {
        addServerHandler({
          route: `${runtimeConfig.public.nuxtAegis.authPath}/${route.path}`,
          handler: resolver.resolve(`./runtime/server/routes/password/${route.file}`),
          method: route.method,
        })
      }
    }

    // MW-1: Authentication middleware
    // Nitro v3 requires a route on every handler; Nitro v2 treats a route-less middleware as global
    addServerHandler({
      route: getNitroVersion() === 3 ? '/**' : undefined,
      handler: resolver.resolve('./runtime/server/middleware/auth'),
      middleware: true,
    })

    // Register Nitro server and app plugins for SSR authentication (if enabled)
    if (options.enableSSR) {
      addNitroPlugin({
        nitro2: resolver.resolve('./runtime/server/plugins/ssr-auth.legacy'),
        nitro3: resolver.resolve('./runtime/server/plugins/ssr-auth'),
      })
      addPlugin(resolver.resolve('./runtime/app/plugins/api.server'))
      addPlugin(resolver.resolve('./runtime/app/plugins/ssr-state.server'))
    }

    // Register client-side route middlewares if enabled
    if (options.clientMiddleware?.enabled) {
      const cm = options.clientMiddleware

      // Validate and normalize configuration
      if (cm.global) {
        // CL-28: When global protection is enabled, ensure publicRoutes is configured
        const userPublicRoutes = cm.publicRoutes || []

        // CL-29: Automatically include redirect destinations in publicRoutes to prevent loops
        const redirectRoutes = [cm.redirectTo, cm.loggedOutRedirectTo]
        const allPublicRoutes = [...new Set([...userPublicRoutes, ...redirectRoutes].filter((route): route is string => Boolean(route)))]

        // Update the config with normalized publicRoutes
        options.clientMiddleware.publicRoutes = allPublicRoutes

        // CL-28: Throw error if no public routes are configured (even after auto-inclusion)
        if (allPublicRoutes.length === 0) {
          throw new Error(
            '[nuxt-aegis] clientMiddleware.global is enabled but no publicRoutes are configured. '
            + 'At minimum, the redirectTo and loggedOutRedirectTo routes will be automatically included.',
          )
        }
      }
      else {
        // CL-32: Warn if publicRoutes is configured but will be ignored
        const userPublicRoutes = cm.publicRoutes || []
        if (userPublicRoutes.length > 0) {
          logger.warn(
            '[nuxt-aegis] clientMiddleware.publicRoutes is configured but will be ignored '
            + 'because clientMiddleware.global is false. The auth-logged-in middleware will only run '
            + 'on pages where you explicitly add it via definePageMeta({ middleware: [\'auth-logged-in\'] }).',
          )
        }
      }

      // Register auth-logged-in middleware
      addRouteMiddleware({
        name: 'auth-logged-in',
        path: resolver.resolve('./runtime/app/middleware/auth-logged-in'),
        global: options.clientMiddleware.global === true,
      })

      // Register auth-logged-out middleware (always non-global, per-page only)
      addRouteMiddleware({
        name: 'auth-logged-out',
        path: resolver.resolve('./runtime/app/middleware/auth-logged-out'),
        global: false,
      })
    }

    // MOCK PROVIDER: Register mock OAuth server routes (development/test only)
    // Only available when NODE_ENV !== 'production'
    const isProduction = process.env.NODE_ENV === 'production'

    if (!isProduction) {
      const mockConfig = options.providers?.mock

      if (mockConfig) {
        // Mock OAuth authorize endpoint
        addServerHandler({
          route: `${runtimeConfig.public.nuxtAegis.authPath}/mock/authorize`,
          handler: resolver.resolve('./runtime/server/routes/mock/authorize.get'),
          method: 'get',
        })

        // Mock OAuth token exchange endpoint
        addServerHandler({
          route: `${runtimeConfig.public.nuxtAegis.authPath}/mock/token`,
          handler: resolver.resolve('./runtime/server/routes/mock/token.post'),
          method: 'post',
        })

        // Mock OAuth userinfo endpoint
        addServerHandler({
          route: `${runtimeConfig.public.nuxtAegis.authPath}/mock/userinfo`,
          handler: resolver.resolve('./runtime/server/routes/mock/userinfo.get'),
          method: 'get',
        })
      }
    }

    // extend nuxt config with nitro storage for refresh tokens
    // Ensure the nitro configuration object exists
    if (!nuxt.options.nitro) {
      nuxt.options.nitro = {}
    }

    // Enable experimental tasks feature for cleanup tasks
    if (!nuxt.options.nitro.experimental) {
      nuxt.options.nitro.experimental = {}
    }
    nuxt.options.nitro.experimental.tasks = true
    // Nitro v3 moved the tasks flag to `features`
    const nitroFeatures = (nuxt.options.nitro as { features?: Record<string, unknown> }).features ||= {}
    nitroFeatures.tasks = true

    // Configure Nitro to include tasks from the module
    nuxt.hook('nitro:config', (nitroConfig) => {
      nitroConfig.scanDirs = nitroConfig.scanDirs || []
      nitroConfig.scanDirs.push(resolver.resolve('./runtime'))

      const cleanupTasks = [
        'cleanup:auth-codes',
        'cleanup:refresh-tokens',
        'cleanup:magic-codes',
        'cleanup:reset-sessions',
      ]
      const scheduledTasks = nitroConfig.scheduledTasks ||= {}
      const configuredTasks = new Set(Object.values(scheduledTasks).flat())
      const defaultTasks = cleanupTasks.filter(task => !configuredTasks.has(task))
      if (defaultTasks.length > 0) {
        const dailyTasks = scheduledTasks['0 2 * * *']
        scheduledTasks['0 2 * * *'] = [
          ...typeof dailyTasks === 'string' ? [dailyTasks] : dailyTasks || [],
          ...defaultTasks,
        ]
      }
    })

    // Nitro v3 renamed `storage` to `kv` and prefers it when both are set,
    // so mounts are written to the key that the running Nitro reads.
    const nitroOptions = nuxt.options.nitro as { storage?: Record<string, object>, kv?: Record<string, object> }
    const mountsKey = getNitroVersion() === 3 ? 'kv' : 'storage'
    const mounts = nitroOptions[mountsKey] ||= {}
    const addMount = (name: string, defaults: object) => {
      mounts[name] = defu(mounts[name], nitroOptions.storage?.[name], defaults)
    }

    // RS-10: Add persistent storage configuration for refresh tokens
    const storageConfig = options.tokenRefresh?.storage || {}
    addMount('refreshTokenStore', {
      driver: storageConfig.driver || 'fs',
      base: storageConfig.base || './.data/refresh-tokens',
    })

    // CS-1, CS-4, PF-3: Add storage configuration for authorization codes
    // Use memory driver for short-lived codes (60s default, better performance, O(1) lookup)
    // PR-11: Server-side in-memory key-value store for temporary CODE storage
    addMount('authCodeStore', { driver: 'memory' })

    // Magic code storage (memory)
    addMount('magicCodeStore', { driver: 'memory' })

    // Reset session storage (memory)
    addMount('resetSessionStore', { driver: 'memory' })

    // Add a routerOption for the AuthCallback page
    // to prevent Vue Router warnings about invalid hash
    nuxt.hook('pages:routerOptions', async (routerOptions) => {
      // Resolve the extension: Nuxt reads this file to check it does not modify routes
      // (needed for experimental.early404 / staticRoutes), and an extensionless path is unreadable.
      const path = await findPath(resolver.resolve('./runtime/app/router.options'))
      routerOptions.files.push({
        path: path || resolver.resolve('./runtime/app/router.options'),
      })
    })

    nuxt.options.alias['#nuxt-aegis/types'] = resolver.resolve('./runtime/types/index')
    nuxt.options.alias['#nuxt-aegis/app'] = resolver.resolve('./runtime/app/index')
    nuxt.options.alias['#nuxt-aegis/server'] = resolver.resolve('./runtime/server/index')
    // Storage and tasks come from different packages in Nitro v2 and v3
    const nitroRuntime = resolveServerVariant({
      nitro2: resolver.resolve('./runtime/server/utils/nitro.legacy'),
      nitro3: resolver.resolve('./runtime/server/utils/nitro'),
    })
    if (nitroRuntime) {
      nuxt.options.alias['#nuxt-aegis/nitro'] = nitroRuntime
    }
    nuxt.hook('prepare:types', ({ nodeTsConfig }) => {
      nodeTsConfig.compilerOptions ||= {}
      nodeTsConfig.compilerOptions.paths ||= {}
      nodeTsConfig.compilerOptions.paths['#nuxt-aegis/types'] = [resolver.resolve('./runtime/types/index')]
    })
    nuxt.hook('nitro:config', (nitroConfig) => {
      nitroConfig.alias = nitroConfig.alias || {}
      nitroConfig.alias['#nuxt-aegis/types'] = resolver.resolve('./runtime/types/index')
      nitroConfig.alias['#nuxt-aegis/server'] = resolver.resolve('./runtime/server/index')
      if (nitroRuntime) {
        nitroConfig.alias['#nuxt-aegis/nitro'] = nitroRuntime
      }
    })

    addTypeTemplate({
      filename: 'types/nuxt-aegis-app.d.ts',
      getContents: () => `import type {} from 'nuxt/app'

declare module 'nuxt/app' {
  interface NuxtApp {
    $api: typeof $fetch
  }
}

declare module 'vue' {
  interface ComponentCustomProperties {
    $api: typeof $fetch
  }
}
`,
    }, {
      nuxt: true,
      nitro: false,
      node: false,
    })

    // Register shared Nuxt type augmentations
    const augmentationPath = resolver.resolve('./runtime/types/augmentation')
    addTypeTemplate({
      filename: 'types/nuxt-aegis.d.ts',
      getContents: () => {
        return `import type {} from ${JSON.stringify(augmentationPath)}\n`
      },
    }, {
      nuxt: true,
      nitro: true,
      node: true,
    })
  },
})
