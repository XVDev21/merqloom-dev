import { permanentRedirect } from 'next/navigation'
// /start is retired: the single entry page is /sign-in. Nothing from the request is forwarded.
export default function Start():never {
  permanentRedirect('/sign-in?mode=create')
}
