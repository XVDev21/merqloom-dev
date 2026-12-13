import 'server-only'

export function isSimulationCheckout() {
  const disposable = process.env.MERQLOOM_TEST_DISPOSABLE === 'yes' || process.env.MERQLOOM_MQ203A_DISPOSABLE === 'yes'
  return process.env.MERQLOOM_CHECKOUT_MODE === 'simulation' && disposable
}
