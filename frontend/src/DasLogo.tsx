import logo from '../../favicon.ico'

/** Use the existing DAS artwork rather than a replacement lettermark. */
export function DasLogo() {
  return <img className="das-logo" src={logo} alt="DAS" width="26" height="26" />
}
