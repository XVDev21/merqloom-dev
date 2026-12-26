import { AccessForm } from '../../(merchant)/access-form'
import { merchantReturn } from './return-path'
type Query = { error?:string; mode?:string | string[]; return?:string | string[] }
export async function generateMetadata({searchParams}:{searchParams:Promise<Query>}) {
  return {
    title:(await searchParams).mode === 'create' ? 'Create merchant account | Merqloom' : 'Merchant sign-in | Merqloom',
    robots:{index:false, follow:false},
  }
}
// The single merchant entry page. Only the exact mode "create" selects account creation; anything else is sign-in.
export default async function SignIn({searchParams}:{searchParams:Promise<Query>}) {
  const { error, mode, return:back } = await searchParams
  return <AccessForm register={mode === 'create'} error={error} back={merchantReturn(back)} />
}
