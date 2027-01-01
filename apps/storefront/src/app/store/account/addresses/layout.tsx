import AccountFrame from '../account-frame'

export default function Layout({ children }:{ children:React.ReactNode }) {
  return <AccountFrame current="/store/account/addresses">{children}</AccountFrame>
}
