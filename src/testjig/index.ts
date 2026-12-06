import "./components/AppComponent"
import { loadTokens } from "./components/design-system/loadTokens"

loadTokens()

const appElement = document.getElementById("app")
if (appElement) {
  const appComponent = document.createElement("app-component")
  appElement.appendChild(appComponent)
} else {
  console.error('Element with id "app" not found.')
}
