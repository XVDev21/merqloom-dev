import { AccessForm } from '../access-form'
export const metadata = { title:'Merchant sign-in | Merqloom' }
export default async function SignIn({searchParams}:{searchParams:Promise<{error?:string}>}) {
  return <AccessForm error={(await searchParams).error} />
}
