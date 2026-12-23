import { AccessForm } from '../access-form'
export const metadata = { title:'Merchant sign-in | Merqloom' }
// The single merchant entry page. Only the exact mode "create" selects account creation; anything else is sign-in.
export default async function SignIn({searchParams}:{searchParams:Promise<{error?:string;mode?:string | string[]}>}) {
  const { error, mode } = await searchParams
  return <AccessForm register={mode === 'create'} error={error} />
}
