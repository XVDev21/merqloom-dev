import { AccessForm } from '../access-form'
export const metadata = { title:'Start your shop | Merqloom' }
export default async function Start({searchParams}:{searchParams:Promise<{error?:string}>}) {
  return <AccessForm register error={(await searchParams).error} />
}
