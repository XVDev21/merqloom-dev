import Review from '../page'

export const dynamic = 'force-dynamic'

export default function Versions() {
  return <Review params={Promise.resolve({history:'list'})} searchParams={Promise.resolve({})} />
}
