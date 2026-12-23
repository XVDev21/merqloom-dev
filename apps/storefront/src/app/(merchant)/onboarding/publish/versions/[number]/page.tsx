import Review from '../../page'

export const dynamic = 'force-dynamic'

export default function Version({params,searchParams}:{
  params:Promise<{number:string}>
  searchParams:Promise<{attempt?:string;error?:string}>
}) {
  return <Review params={params} searchParams={searchParams} />
}
