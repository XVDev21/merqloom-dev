/** @type {import('next').NextConfig} */
const config = {
  // Development request and browser-console logs can contain checkout data.
  // MQ-401-1: Next's default is 1 MB. Merchant actions carry text fields only. An over-limit action still answers 500 in Next 16.3.8.
  experimental: { serverActions: { bodySizeLimit: '64kb' } },
  logging: { incomingRequests: false, serverFunctions: false, browserToTerminal: false },
  // The Compose dev server listens on all container interfaces but is
  // published only on the host's loopback address.
  ...(process.env.MERQLOOM_LOOPBACK_HTTP === 'true' ? { allowedDevOrigins: ['localhost', '127.0.0.1'] } : {}),
}

export default config
