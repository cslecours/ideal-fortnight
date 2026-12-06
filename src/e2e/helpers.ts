import { utf8ToB64, XMPPClient, type XMPPClientOptions } from "../lib/index"

export interface E2EAccount {
  user: string
  password: string
  bareJid: string
}

export interface E2EConfig {
  url: string
  domain: string
  mucDomain: string
  httpBaseUrl: string
  admin: E2EAccount
  alice: E2EAccount
  bob: E2EAccount
}

function getEnv(): Record<string, string | undefined> {
  return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {}
}

export function loadE2EConfig(): E2EConfig {
  const env = getEnv()
  const domain = env.XMPP_E2E_DOMAIN ?? "ideal-fortnight.example"
  const mucDomain = env.XMPP_E2E_MUC_DOMAIN ?? `conference.${domain}`
  const url = env.XMPP_E2E_URL ?? `wss://${domain}:5443/ws`
  const parsedWs = new URL(url)
  const httpScheme = parsedWs.protocol === "wss:" ? "https:" : "http:"
  const httpBaseUrl = env.XMPP_E2E_HTTP_BASE ?? `${httpScheme}//${parsedWs.host}`

  const adminUser = env.XMPP_E2E_ADMIN_USER ?? "admin"
  const adminPass = env.XMPP_E2E_ADMIN_PASS ?? "passw0rd"
  const aliceUser = env.XMPP_E2E_ALICE_USER ?? "alice"
  const alicePass = env.XMPP_E2E_ALICE_PASS ?? "alicepass"
  const bobUser = env.XMPP_E2E_BOB_USER ?? "bob"
  const bobPass = env.XMPP_E2E_BOB_PASS ?? "bobpass"

  return {
    url,
    domain,
    mucDomain,
    httpBaseUrl,
    admin: { user: adminUser, password: adminPass, bareJid: `${adminUser}@${domain}` },
    alice: { user: aliceUser, password: alicePass, bareJid: `${aliceUser}@${domain}` },
    bob: { user: bobUser, password: bobPass, bareJid: `${bobUser}@${domain}` },
  }
}

/**
 * Best-effort account provisioning via ejabberd `mod_http_api` (`/api/register`) using the
 * local admin account. Silently succeeds when accounts already exist or if HTTP API registration
 * is unavailable (e.g., accounts were pre-created with `ejabberdctl register`).
 */
export async function ensureTestUsers(config: E2EConfig): Promise<void> {
  const authHeader = `Basic ${utf8ToB64(`${config.admin.bareJid}:${config.admin.password}`)}`
  for (const account of [config.alice, config.bob]) {
    try {
      await fetch(`${config.httpBaseUrl}/api/register`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: authHeader,
        },
        body: JSON.stringify({
          user: account.user,
          host: config.domain,
          password: account.password,
        }),
      })
    } catch {
      // Fall through to actual XMPP connect, which reports actionable connection/TLS diagnostics
    }
  }
}

/**
 * Create and connect an `XMPPClient` for an E2E account with a unique resource suffix.
 */
export async function connectAccount(
  config: E2EConfig,
  account: E2EAccount,
  resourcePrefix: string,
  options?: {
    clientOptions?: XMPPClientOptions
    reconnect?: boolean | { initialDelayMs?: number; maxDelayMs?: number; maxAttempts?: number }
    sasl2?: boolean
    beforeConnect?: (client: XMPPClient) => void
  }
): Promise<XMPPClient> {
  const client = new XMPPClient(options?.clientOptions)
  options?.beforeConnect?.(client)

  const resource = `${resourcePrefix}-${crypto.randomUUID().slice(0, 8)}`
  try {
    await client.connect({
      url: config.url,
      reconnect: options?.reconnect ?? false,
      sasl2: options?.sasl2,
      auth: {
        domain: config.domain,
        authcid: account.user,
        authzid: account.bareJid,
        pass: account.password,
        resource,
      },
    })
  } catch (error) {
    await client.dispose().catch(() => {})
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(
      `Failed to connect ${account.bareJid} to ${config.url} (${reason}).\n` +
        `Make sure ejabberd-local is running (npm run start-local-env), test users exist (sh ./ejabberd-local/register-test-users.sh), ` +
        `and Node trusts the mkcert CA (set NODE_EXTRA_CA_CERTS="$(mkcert -CAROOT)/rootCA.pem" or NODE_TLS_REJECT_UNAUTHORIZED=0).`
    )
  }

  return client
}

/**
 * Wait until `predicate` returns a truthy value or reject on timeout.
 */
export async function waitFor<T>(
  predicate: () => T | undefined | false | null,
  timeoutMs = 10_000,
  intervalMs = 50,
  label: string | (() => string) = "condition"
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = predicate()
    if (value) {
      return value
    }
    await sleep(intervalMs)
  }
  const resolvedLabel = typeof label === "function" ? label() : label
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${resolvedLabel}`)
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
