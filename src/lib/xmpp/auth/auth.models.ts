export interface AuthData {
  domain: string
  authzid?: string
  authcid?: string
  pass?: string
  resource?: string
  /** Request RFC 4505 SASL ANONYMOUS authentication (e.g. guest / public MUC access). */
  anonymous?: boolean
  /** Optional RFC 4505 trace information sent as base64 in the ANONYMOUS initial response. */
  trace?: string
}
