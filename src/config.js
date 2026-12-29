export const loadConfig = (env = process.env) => {
  const maxConnections = Number(env.MAX_CONNECTIONS) || 500;
  return {
    port: Number(env.PORT || 8787),
    mongoUri: env.MONGODB_URI || '',
    allowedOrigin: env.ALLOWED_ORIGIN || '*',
    proxyHops: Number(env.TRUSTED_PROXY_HOPS || 1),
    maxConnections,
    maxPerAddress: Number(env.MAX_PER_ADDRESS) || maxConnections,
  };
};
