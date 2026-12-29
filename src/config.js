export const loadConfig = (env = process.env) => ({
  port: Number(env.PORT || 8787),
  mongoUri: env.MONGODB_URI || '',
  allowedOrigin: env.ALLOWED_ORIGIN || '*',
  maxConnections: Number(env.MAX_CONNECTIONS || 500),
  proxyHops: Number(env.TRUSTED_PROXY_HOPS || 1),
});
