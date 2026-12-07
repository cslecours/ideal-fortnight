export { b64ToBytes, b64ToUtf8, bytesToB64, fromB64, toB64, utf8ToB64 } from "./crypto/b64"
export { sha1, sha1Hex } from "./crypto/crypto.ponyfill"
export { Websocket, type WebsocketOptions } from "./websocket/websocket"
export { ConnectionStatus } from "./websocket/websocket.models"
export { createElement } from "./xml/createElement"
export { type BasicReturnType, fromElement } from "./xml/fromElement"
export { findChildElement, getChildElements, getChildText, isElement, isTextNode, parseXml } from "./xml/parseXml"
export { createDocumentElement, render } from "./xml/render"
export type { XmlAttributes, XmlElement, XmlNode } from "./xml/xmlElement"
export { type DoAuthOptions, doAuth } from "./xmpp/auth/auth"
export type { AuthData } from "./xmpp/auth/auth.models"
export { anonymousAuthChallenge, plainAuthChallenge, xOauth2Challenge } from "./xmpp/auth/sasl"
export {
  type Bind2InlineOptions,
  computeHtInitialResponse,
  doSasl2Auth,
  type FastMechanism,
  type FastToken,
  parseSasl2Feature,
  type Sasl2FeatureInfo,
  type Sasl2InlineCapabilities,
  type Sasl2Options,
  type Sasl2Result,
  sasl2AbortStanza,
  sasl2ResponseStanza,
  type UserAgentInfo,
  verifyHtResponderData,
} from "./xmpp/auth/sasl2"
export {
  buildDowngradeProtectionString,
  computeDowngradeProtectionHash,
  createScramSession,
  type DowngradeProtectionFormat,
  type ScramDowngradeProtectionOptions,
  type ScramMechanism,
  type ScramSession,
} from "./xmpp/auth/scram"
export { authResponseStanza, authStanza, bindStanza, closeStanza, openStanza } from "./xmpp/auth/xmlAuthMessages"
export { BaseXMPPPlugin, ListenerSet, type Unsubscribe } from "./xmpp/BasePlugin"
export {
  buildCapabilities,
  type Capabilities,
  type CapabilityForm,
  type CapabilityFormField,
  type CapabilityIdentity,
  compareOctets,
  toVerHash,
  toVerString,
} from "./xmpp/disco/caps/capabilities"
export { capabilitiesCache } from "./xmpp/disco/caps/capabilitiesCache"
export { DiscoPlugin, type DiscoPluginOptions, type PeerCapsInfo } from "./xmpp/disco/DiscoPlugin"
export {
  type DiscoItem,
  discoInfoQueryStanza,
  discoInfoResultStanza,
  discoItemsQueryStanza,
  discoItemsResultStanza,
} from "./xmpp/disco/discoElements"
export { fromDiscoResult } from "./xmpp/disco/discoResult"
export {
  buildDataForm,
  buildSubmitForm,
  type DataForm,
  type DataFormField,
  type DataFormFieldType,
  type DataFormOption,
  type DataFormType,
  getFieldValue,
  getFieldValues,
  parseDataForm,
  parseDataForms,
} from "./xmpp/extensions/dataForms"
export { buildDelay, type DelayInfo, parseDelay } from "./xmpp/extensions/delay"
export { EME_NAMESPACES, type ExplicitMessageEncryption, emeElement, parseEme } from "./xmpp/extensions/eme"
export { buildForwarded, type ForwardedStanza, parseForwarded } from "./xmpp/extensions/forwarding"
export {
  hintElement,
  type MessageProcessingHint,
  noCopyHint,
  noPermanentStoreHint,
  noStoreHint,
  parseHints,
  storeHint,
} from "./xmpp/extensions/hints"
export {
  isValidCorrectionSender,
  type MessageCorrection,
  parseMessageCorrection,
  replaceElement,
} from "./xmpp/extensions/messageCorrection"
export { occupantIdElement, parseOccupantId } from "./xmpp/extensions/occupantId"
export { type MessageReactions, parseReactions, reactionsElement } from "./xmpp/extensions/reactions"
export {
  type FallbackIndication,
  type FallbackRange,
  fallbackElement,
  type MessageReply,
  parseFallbacks,
  parseReply,
  replyElement,
  stripFallbackBody,
} from "./xmpp/extensions/replies"
export {
  type MessageModerationInfo,
  type MessageRetraction,
  moderatedRetractElement,
  moderateMessageElement,
  parseRetraction,
  retractElement,
} from "./xmpp/extensions/retraction"
export { buildRsmSet, parseRsmSet, type RsmRequest, type RsmSet } from "./xmpp/extensions/rsm"
export {
  getTrustedStanzaId,
  originIdElement,
  type ParsedStanzaIds,
  parseStanzaIds,
  type StanzaId,
  stanzaIdElement,
} from "./xmpp/extensions/stanzaIds"
export { getBareJidFromJid, getDomain, getNodeFromJid, getResourceFromJid, type ParsedJid, parseJid } from "./xmpp/jid"
export {
  BOOKMARKS_PUBLISH_OPTIONS,
  type Bookmark,
  type BookmarksChangeEvent,
  BookmarksPlugin,
  type BookmarksPluginOptions,
  buildBookmarkConference,
  parseBookmarkItem,
} from "./xmpp/muc/BookmarksPlugin"
export {
  type DirectMucInvite,
  type DirectMucInviteOptions,
  directMucInviteElement,
  type MucAffiliation,
  type MucJoinOptions,
  type MucMessage,
  type MucModerationEvent,
  type MucOccupant,
  type MucOccupantEvent,
  MucPlugin,
  type MucPluginOptions,
  type MucRole,
  type MucRoomState,
  type MucSelfPingOptions,
  type MucSelfPingResult,
  type MucSelfPingStatus,
  parseDirectMucInvite,
} from "./xmpp/muc/MucPlugin"
export {
  type MucSubEvent,
  type MucSubMessagePayload,
  MucSubPlugin,
  type MucSubPluginOptions,
  parseMucSubEvents,
} from "./xmpp/muc/MucSubPlugin"
export {
  getRoomsSubscriptions,
  type MucSubSubscriptionType,
  type RoomAffiliation,
  subscribeToRoom,
  unsubscribeFromRoom,
} from "./xmpp/muc/queries"
export { Namespaces } from "./xmpp/namespaces"
export {
  type DecryptFromDeviceParams,
  decryptOmemoPayload,
  type EncryptForDeviceParams,
  encryptOmemoPayload,
  type GeneratedDeviceMaterial,
  type OmemoCryptoEngine,
  WebCryptoOmemoEngine,
} from "./xmpp/omemo/OmemoCrypto"
export {
  type DecryptedOmemoMessage,
  OmemoPlugin,
  type OmemoPluginOptions,
  type OmemoTrustPolicy,
  type SendEncryptedMessageOptions,
} from "./xmpp/omemo/OmemoPlugin"
export {
  createNodeFileOmemoStore,
  IndexedDbOmemoStore,
  type IndexedDbOmemoStoreOptions,
  type OmemoSerializationBackend,
  SerializedOmemoStore,
} from "./xmpp/omemo/OmemoStorageAdapters"
export {
  InMemoryOmemoStore,
  type OmemoKeyPair,
  type OmemoPreKeyRecord,
  type OmemoSessionRecord,
  type OmemoSignedPreKeyRecord,
  type OmemoStore,
  type OmemoTrustState,
} from "./xmpp/omemo/OmemoStore"
export {
  buildBundleElement,
  buildDeviceListElement,
  buildEncryptedElement,
  buildSceEnvelope,
  type OmemoBundle,
  type OmemoDeviceInfo,
  type OmemoEncryptedKey,
  type OmemoEncryptedPayload,
  parseBundleElement,
  parseDeviceListElement,
  parseEncryptedElement,
  parseSceEnvelope,
  type SceEnvelope,
} from "./xmpp/omemo/omemoElements"
export {
  type AvatarData,
  type AvatarDimensions,
  type AvatarInfo,
  type AvatarMetadataEvent,
  AvatarPlugin,
  type AvatarPluginOptions,
  buildAvatarDataElement,
  buildAvatarMetadataElement,
  parseAvatarMetadata,
} from "./xmpp/plugins/AvatarPlugin"
export {
  BlockingPlugin,
  type BlockingPluginOptions,
  type BlocklistChangeAction,
  type BlocklistChangeEvent,
  blockElement,
  blocklistQueryElement,
  unblockElement,
} from "./xmpp/plugins/BlockingPlugin"
export {
  type CarbonMessage,
  CarbonsPlugin,
  type CarbonsPluginOptions,
  disableCarbon,
  enableCarbon,
  parseCarbonMessage,
  privateCarbonHint,
  withCarbons,
} from "./xmpp/plugins/CarbonsPlugin"
export {
  type ChatMarkerEvent,
  ChatMarkersPlugin,
  type ChatMarkersPluginOptions,
  type ChatMarkerType,
  chatMarkerElement,
  type DeliveryReceiptEvent,
  hasReceiptRequest,
  isMarkable,
  markableElement,
  parseChatMarker,
  parseDeliveryReceipt,
  receiptReceivedElement,
  receiptRequestElement,
} from "./xmpp/plugins/ChatMarkersPlugin"
export {
  type ChatState,
  type ChatStateEvent,
  ChatStatesPlugin,
  type ChatStatesPluginOptions,
  chatStateElement,
  parseChatState,
} from "./xmpp/plugins/ChatStatesPlugin"
export {
  type ClientState,
  ClientStatePlugin,
  csiActiveElement,
  csiInactiveElement,
  type VisibilityDocument,
} from "./xmpp/plugins/ClientStatePlugin"
export {
  HttpUploadPlugin,
  type HttpUploadPluginOptions,
  type OobData,
  oobElement,
  parseOob,
  parseUploadSlot,
  sanitizeSlotHeaders,
  type UploadFileOptions,
  type UploadServiceInfo,
  type UploadSlot,
} from "./xmpp/plugins/HttpUploadPlugin"
export {
  type ArchivedMessage,
  type MamQueryOptions,
  type MamQueryResult,
  MessageArchiveManagementPlugin,
  parseMamResult,
  type QueryOptions,
  type QueryResult,
} from "./xmpp/plugins/MessageArchiveManagementPlugin"
export {
  buildMdsDisplayedElement,
  MDS_PUBLISH_OPTIONS,
  type MdsChangeEvent,
  type MdsDisplayedEntry,
  MessageDisplayedSyncPlugin,
  type MessageDisplayedSyncPluginOptions,
  parseMdsDisplayedItem,
} from "./xmpp/plugins/MessageDisplayedSyncPlugin"
export {
  type NicknameEvent,
  NicknamePlugin,
  type NicknamePluginOptions,
  nickElement,
  parseNick,
} from "./xmpp/plugins/NicknamePlugin"
export { PingPlugin, type PingPluginOptions, pingElement } from "./xmpp/plugins/PingPlugin"
export {
  type PresenceInfo,
  PresencePlugin,
  type PresenceShow,
  type PresenceType,
  parsePresence,
} from "./xmpp/plugins/PresencePlugin"
export {
  type PubSubEvent,
  type PubSubEventType,
  type PubSubFormValues,
  type PubSubGetItemsOptions,
  type PubSubItem,
  PubSubPlugin,
  type PubSubPluginOptions,
  parsePubSubEvents,
  parsePubSubItem,
} from "./xmpp/plugins/PubSubPlugin"
export {
  buildSoftwareVersionElement,
  parseSoftwareVersion,
  type SoftwareVersion,
  SoftwareVersionPlugin,
  type SoftwareVersionPluginOptions,
} from "./xmpp/plugins/SoftwareVersionPlugin"
export {
  incrementHandledCount,
  parseSmEnabled,
  parseSmFailed,
  resumeStream,
  SM_NAMESPACE,
  type StreamManagementContext,
  type StreamManagementOptions,
  StreamManagementPlugin,
  type StreamManagementPluginOptions,
  withStreamManagement,
} from "./xmpp/plugins/StreamManagementPlugin"
export {
  buildVCardElement,
  parseVCard,
  type VCard,
  type VCardName,
  type VCardPhoto,
  VCardPlugin,
  type VCardPluginOptions,
  VCardTempPlugin,
} from "./xmpp/plugins/VCardPlugin"
export {
  parseRosterItem,
  Roster,
  type RosterCacheSnapshot,
  type RosterItem,
  RosterPlugin,
  type RosterPushItem,
  type RosterSubscription,
} from "./xmpp/roster/RosterPlugin"
export { rosterGet, rosterSet } from "./xmpp/roster/rosterStanzas"
export {
  capabilitiesStanzaPart,
  type IqStanzaAttrs,
  iqErrorStanza,
  iqResultStanza,
  iqStanza,
  presenceStanza,
  queryStanzaPart,
} from "./xmpp/stanza"
export {
  ALT_CONNECTION_REL,
  type AltConnectionDiscoveryResult,
  type AltConnectionEndpoint,
  type DiscoverAltConnectionsOptions,
  discoverAltConnections,
  discoverWebSocketUrl,
  parseHostMetaJson,
  parseHostMetaXml,
} from "./xmpp/stream/altConnections"
export { extractChannelBindingTypes, featureDetection, hasFeature, isStreamFeatures } from "./xmpp/stream/featureDetection"
export type { IqHandler, IqHandlerCriteria, StanzaFilter, XMPPPluginAPI } from "./xmpp/XMPP.api"
export {
  type ClientMessage,
  type ClientMessageSource,
  createPlugin,
  type SendChatMessageOptions,
  XMPPClient,
  type XMPPClientOptions,
  type XMPPPlugin,
} from "./xmpp/XMPPClient"
export { type ConnectOptions, computeBackoffDelay, type ReconnectOptions, XMPPConnection, XMPPConnectionState } from "./xmpp/XMPPConnection"
export {
  BindError,
  type DefinedConditions,
  detectErrors,
  type ErrorType,
  parseStreamError,
  SASLError,
  StanzaError,
  StreamError,
} from "./xmpp/xmpp.errors"
