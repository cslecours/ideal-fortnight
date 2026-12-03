import tokens from "./tokens.json"

const THEME_STORAGE_KEY = "xmpp-testjig-theme"

export type ThemeMode = "system" | "light" | "dark"

export function getSavedTheme(): ThemeMode {
  const raw = localStorage.getItem(THEME_STORAGE_KEY)
  if (raw === "light" || raw === "dark" || raw === "system") {
    return raw
  }
  return "system"
}

export function applyTheme(mode: ThemeMode): void {
  localStorage.setItem(THEME_STORAGE_KEY, mode)
  if (mode === "system") {
    document.documentElement.removeAttribute("data-theme")
    document.documentElement.style.colorScheme = "light dark"
  } else {
    document.documentElement.setAttribute("data-theme", mode)
    document.documentElement.style.colorScheme = mode
  }
}

export function loadTokens(): void {
  const stylesheet = new CSSStyleSheet()
  const declarations = Object.entries(tokens)
    .map(([key, value]) => `  --${key}: ${value};`)
    .join("\n")
  stylesheet.insertRule(`:root {\n${declarations}\n}`)
  document.adoptedStyleSheets = [stylesheet, ...document.adoptedStyleSheets]
  applyTheme(getSavedTheme())
}
