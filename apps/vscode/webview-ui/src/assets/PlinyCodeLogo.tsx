import "./PlinyCodeLogo.css"
import logoDark from "./plinycode-logo-dark.png"
import logoDarkChristmas from "./plinycode-logo-dark-christmas.png"
import logoLight from "./plinycode-logo-light.png"
import logoLightChristmas from "./plinycode-logo-light-christmas.png"

const PlinyCodeLogo = ({ christmas = false }: { christmas?: boolean }) => (
	<div aria-label="PlinyCode — AI, Code & Rock ’n’ Roll" className="plinycode-brand-logo" role="img">
		<img alt="" aria-hidden="true" className="plinycode-brand-logo-light" src={christmas ? logoLightChristmas : logoLight} />
		<img alt="" aria-hidden="true" className="plinycode-brand-logo-dark" src={christmas ? logoDarkChristmas : logoDark} />
	</div>
)
export default PlinyCodeLogo
