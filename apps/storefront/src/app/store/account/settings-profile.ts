export type SettingsProfile = {
  name?: string
  email?: string
  emailVerified?: boolean
  provider: 'google' | 'apple' | 'password' | 'other'
  orders: boolean
}

const shared = (value: unknown) => typeof value === 'string' ? value.trim() || undefined : undefined

// Only present claims from the SDK session. The subject identifies the provider
// for display only and never becomes a profile field or a permission.
export function settingsProfile(user: {sub:string; name?:unknown; email?:unknown; email_verified?:unknown}, orders:boolean): SettingsProfile {
  const email = shared(user.email)
  const name = shared(user.name)
  const provider = user.sub.startsWith('google-oauth2|') ? 'google'
    : user.sub.startsWith('apple|') ? 'apple'
    : user.sub.startsWith('auth0|') ? 'password' : 'other'
  return {
    email, name:name === email ? undefined : name, provider,
    emailVerified:email && typeof user.email_verified === 'boolean' ? user.email_verified : undefined,
    orders:orders && Boolean(email),
  }
}
