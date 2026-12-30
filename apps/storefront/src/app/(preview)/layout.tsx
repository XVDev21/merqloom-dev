import ActionIcon from '../components/action-icon'
import { Appearance } from '../components/appearance'
import palette from '../components/palette.module.css'
import { signOutApplicant } from '../(merchant)/actions'
import styles from './preview-shell.module.css'

export const metadata = {title:'Private preview | Merqloom',robots:{index:false,follow:false}}

export default function PreviewLayout({children}:{children:React.ReactNode}) {
  return <div className={`${palette.site} ${styles.shell}`}>
    <header className={styles.toolbar}>
      <strong>Private preview</strong>
      <a href="/onboarding/presentation">Edit presentation</a>
      <a href="/onboarding">Back to setup</a>
      <Appearance />
      <form action={signOutApplicant}><button><ActionIcon name="sign-out"/>Sign out</button></form>
    </header>
    <main className={styles.content}>{children}</main>
  </div>
}
