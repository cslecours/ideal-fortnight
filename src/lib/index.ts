export { b64ToBytes, b64ToUtf8, bytesToB64, fromB64, toB64, utf8ToB64 } from "./crypto/b64.js"
export { sha1, sha1Hex } from "./crypto/crypto.ponyfill.js"
export { Websocket, type WebsocketOptions } from "./websocket/websocket.js"
export { ConnectionStatus } from "./websocket/websocket.models.js"
export { createElement } from "./xml/createElement.js"
export { type BasicReturnType, fromElement } from "./xml/fromElement.js"
export { findChildElement, getChildElements, getChildText, isElement, isTextNode, parseXml } from "./xml/parseXml.js"
export { createDocumentElement, render } from "./xml/render.js"
export type { XmlAttributes, XmlElement, XmlNode } from "./xml/xmlElement.js"
export { type DoAuthOptions, doAuth } from "./xmpp/auth/auth.js"
export type { AuthData } from "./xmpp/auth/auth.models.js"
export { anonymousAuthChallenge, plainAuthChallenge, xOauth2Challenge } from "./xmpp/auth/sasl.js"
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
} from "./xmpp/auth/sasl2.js"
export {
  buildDowngradeProtectionString,
  computeDowngradeProtectionHash,
  createScramSession,
  type DowngradeProtectionFormat,
  type ScramDowngradeProtectionOptions,
  type ScramMechanism,
  type ScramSession,
} from "./xmpp/auth/scram.js"
export { authResponseStanza, authStanza, bindStanza, closeStanza, openStanza } from "./xmpp/auth/xmlAuthMessages.js"
export { BaseXMPPPlugin, ListenerSet, type Unsubscribe } from "./xmpp/BasePlugin.js"
export {
  buildCapabilities,
  type Capabilities,
  type CapabilityForm,
  type CapabilityFormField,
  type CapabilityIdentity,
  compareOctets,
  toVerHash,
  toVerString,
} from "./xmpp/disco/caps/capabilities.js"
export { capabilitiesCache } from "./xmpp/disco/caps/capabilitiesCache.js"
export { DiscoPlugin, type DiscoPluginOptions, type PeerCapsInfo } from "./xmpp/disco/DiscoPlugin.js"
export {
  type DiscoItem,
  discoInfoQueryStanza,
  discoInfoResultStanza,
  discoItemsQueryStanza,
  discoItemsResultStanza,
} from "./xmpp/disco/discoElements.js"
export { fromDiscoResult } from "./xmpp/disco/discoResult.js"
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
} from "./xmpp/extensions/dataForms.js"
export { buildDelay, type DelayInfo, parseDelay } from "./xmpp/extensions/delay.js"
export { EME_NAMESPACES, type ExplicitMessageEncryption, emeElement, parseEme } from "./xmpp/extensions/eme.js"
export {
  computeFileHash,
  decryptEsfsFile,
  type EncryptEsfsOptions,
  type EncryptedEsfsResult,
  type EncryptedFileSource,
  type EsfsCipher,
  encryptFileForEsfs,
  type FileHash,
  type FileMetadata,
  type FileSharingAttachment,
  type FileThumbnail,
  fileHashElement,
  fileMetadataElement,
  fileSharingElement,
  parseFileHashes,
  parseFileMetadata,
  parseFileSharing,
  type XmppHashAlgo,
} from "./xmpp/extensions/fileSharing.js"
export { buildForwarded, type ForwardedStanza, parseForwarded } from "./xmpp/extensions/forwarding.js"
export {
  hintElement,
  type MessageProcessingHint,
  noCopyHint,
  noPermanentStoreHint,
  noStoreHint,
  parseHints,
  storeHint,
} from "./xmpp/extensions/hints.js"
export {
  isValidCorrectionSender,
  type MessageCorrection,
  parseMessageCorrection,
  replaceElement,
} from "./xmpp/extensions/messageCorrection.js"
export {
  isUnstyledMessage,
  parseInlineStyling,
  parseMessageStyling,
  type StylingBlock,
  type StylingSpan,
  stripMessageStyling,
  unstyledElement,
} from "./xmpp/extensions/messageStyling.js"
export { occupantIdElement, parseOccupantId } from "./xmpp/extensions/occupantId.js"
export { type MessageReactions, parseReactions, reactionsElement } from "./xmpp/extensions/reactions.js"
export {
  type FallbackIndication,
  type FallbackRange,
  fallbackElement,
  type MessageReply,
  parseFallbacks,
  parseReply,
  replyElement,
  stripFallbackBody,
} from "./xmpp/extensions/replies.js"
export {
  type MessageModerationInfo,
  type MessageRetraction,
  moderatedRetractElement,
  moderateMessageElement,
  parseRetraction,
  retractElement,
} from "./xmpp/extensions/retraction.js"
export { buildRsmSet, parseRsmSet, type RsmRequest, type RsmSet } from "./xmpp/extensions/rsm.js"
export {
  getTrustedStanzaId,
  originIdElement,
  type ParsedStanzaIds,
  parseStanzaIds,
  type StanzaId,
  stanzaIdElement,
} from "./xmpp/extensions/stanzaIds.js"
export { getBareJidFromJid, getDomain, getNodeFromJid, getResourceFromJid, type ParsedJid, parseJid } from "./xmpp/jid.js"
export {
  BOOKMARKS_PUBLISH_OPTIONS,
  type Bookmark,
  type BookmarksChangeEvent,
  BookmarksPlugin,
  type BookmarksPluginOptions,
  buildBookmarkConference,
  parseBookmarkItem,
} from "./xmpp/muc/BookmarksPlugin.js"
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
} from "./xmpp/muc/MucPlugin.js"
export {
  type MucSubEvent,
  type MucSubMessagePayload,
  MucSubPlugin,
  type MucSubPluginOptions,
  parseMucSubEvents,
} from "./xmpp/muc/MucSubPlugin.js"
export {
  getRoomsSubscriptions,
  type MucSubSubscriptionType,
  type RoomAffiliation,
  subscribeToRoom,
  unsubscribeFromRoom,
} from "./xmpp/muc/queries.js"
export { Namespaces } from "./xmpp/namespaces.js"
export {
  type DecryptFromDeviceParams,
  decryptOmemoPayload,
  type EncryptForDeviceParams,
  encryptOmemoPayload,
  type GeneratedDeviceMaterial,
  type OmemoCryptoEngine,
  WebCryptoOmemoEngine,
} from "./xmpp/omemo/OmemoCrypto.js"
export {
  type DecryptedOmemoMessage,
  OmemoPlugin,
  type OmemoPluginOptions,
  type OmemoTrustPolicy,
  type SendEncryptedMessageOptions,
} from "./xmpp/omemo/OmemoPlugin.js"
export {
  createNodeFileOmemoStore,
  IndexedDbOmemoStore,
  type IndexedDbOmemoStoreOptions,
  type OmemoSerializationBackend,
  SerializedOmemoStore,
} from "./xmpp/omemo/OmemoStorageAdapters.js"
export {
  InMemoryOmemoStore,
  type OmemoKeyPair,
  type OmemoPreKeyRecord,
  type OmemoSessionRecord,
  type OmemoSignedPreKeyRecord,
  type OmemoStore,
  type OmemoTrustState,
} from "./xmpp/omemo/OmemoStore.js"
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
} from "./xmpp/omemo/omemoElements.js"
export {
  type AdHocCommandAction,
  type AdHocCommandActions,
  type AdHocCommandHandler,
  type AdHocCommandHandlerResult,
  type AdHocCommandNote,
  type AdHocCommandNoteType,
  type AdHocCommandRequest,
  type AdHocCommandResponse,
  type AdHocCommandStatus,
  type AdHocCommandStepAction,
  AdHocCommandsPlugin,
  type AdHocCommandsPluginOptions,
  buildCommandElement,
  buildCommandResultElement,
  parseCommandResponse,
} from "./xmpp/plugins/AdHocCommandsPlugin.js"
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
} from "./xmpp/plugins/AvatarPlugin.js"
export {
  BlockingPlugin,
  type BlockingPluginOptions,
  type BlocklistChangeAction,
  type BlocklistChangeEvent,
  blockElement,
  blocklistQueryElement,
  unblockElement,
} from "./xmpp/plugins/BlockingPlugin.js"
export {
  type CarbonMessage,
  CarbonsPlugin,
  type CarbonsPluginOptions,
  disableCarbon,
  enableCarbon,
  parseCarbonMessage,
  privateCarbonHint,
  withCarbons,
} from "./xmpp/plugins/CarbonsPlugin.js"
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
} from "./xmpp/plugins/ChatMarkersPlugin.js"
export {
  type ChatState,
  type ChatStateEvent,
  ChatStatesPlugin,
  type ChatStatesPluginOptions,
  chatStateElement,
  parseChatState,
} from "./xmpp/plugins/ChatStatesPlugin.js"
export {
  type ClientState,
  ClientStatePlugin,
  csiActiveElement,
  csiInactiveElement,
  type VisibilityDocument,
} from "./xmpp/plugins/ClientStatePlugin.js"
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
} from "./xmpp/plugins/HttpUploadPlugin.js"
export {
  type ArchivedMessage,
  type MamQueryOptions,
  type MamQueryResult,
  MessageArchiveManagementPlugin,
  parseMamResult,
  type QueryOptions,
  type QueryResult,
} from "./xmpp/plugins/MessageArchiveManagementPlugin.js"
export {
  buildMdsDisplayedElement,
  MDS_PUBLISH_OPTIONS,
  type MdsChangeEvent,
  type MdsDisplayedEntry,
  MessageDisplayedSyncPlugin,
  type MessageDisplayedSyncPluginOptions,
  parseMdsDisplayedItem,
} from "./xmpp/plugins/MessageDisplayedSyncPlugin.js"
export {
  type NicknameEvent,
  NicknamePlugin,
  type NicknamePluginOptions,
  nickElement,
  parseNick,
} from "./xmpp/plugins/NicknamePlugin.js"
export { PingPlugin, type PingPluginOptions, pingElement } from "./xmpp/plugins/PingPlugin.js"
export {
  idleElement,
  type PresenceInfo,
  PresencePlugin,
  type PresencePluginOptions,
  type PresenceShow,
  type PresenceType,
  parseIdle,
  parsePresence,
} from "./xmpp/plugins/PresencePlugin.js"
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
} from "./xmpp/plugins/PubSubPlugin.js"
export {
  disablePushElement,
  enablePushElement,
  type PushNotificationSummary,
  PushNotificationsPlugin,
  type PushNotificationsPluginOptions,
  type PushPublishOptions,
  type PushRegistration,
  parsePushNotification,
} from "./xmpp/plugins/PushNotificationsPlugin.js"
export {
  buildRegistrationQuery,
  parseRegistrationQuery,
  type RegistrationFields,
  RegistrationPlugin,
  type RegistrationPluginOptions,
  type RegistrationRequirements,
} from "./xmpp/plugins/RegistrationPlugin.js"
export {
  buildSoftwareVersionElement,
  parseSoftwareVersion,
  type SoftwareVersion,
  SoftwareVersionPlugin,
  type SoftwareVersionPluginOptions,
} from "./xmpp/plugins/SoftwareVersionPlugin.js"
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
} from "./xmpp/plugins/StreamManagementPlugin.js"
export {
  buildVCard4Element,
  parseVCard4,
  type VCard4,
  type VCard4Event,
  type VCard4Name,
  VCard4Plugin,
  type VCard4PluginOptions,
} from "./xmpp/plugins/VCard4Plugin.js"
export {
  buildVCardElement,
  computeVCardPhotoHash,
  parseVCard,
  parseVCardAvatarUpdate,
  type VCard,
  type VCardAvatarUpdate,
  type VCardName,
  type VCardPhoto,
  VCardPlugin,
  type VCardPluginOptions,
  VCardTempPlugin,
  vcardUpdateElement,
} from "./xmpp/plugins/VCardPlugin.js"
export {
  parseRosterItem,
  Roster,
  type RosterCacheSnapshot,
  type RosterItem,
  RosterPlugin,
  type RosterPushItem,
  type RosterSubscription,
} from "./xmpp/roster/RosterPlugin.js"
export { rosterGet, rosterSet } from "./xmpp/roster/rosterStanzas.js"
export {
  capabilitiesStanzaPart,
  type IqStanzaAttrs,
  iqErrorStanza,
  iqResultStanza,
  iqStanza,
  presenceStanza,
  queryStanzaPart,
} from "./xmpp/stanza.js"
export {
  ALT_CONNECTION_REL,
  type AltConnectionDiscoveryResult,
  type AltConnectionEndpoint,
  type DiscoverAltConnectionsOptions,
  discoverAltConnections,
  discoverWebSocketUrl,
  parseHostMetaJson,
  parseHostMetaXml,
} from "./xmpp/stream/altConnections.js"
export { extractChannelBindingTypes, featureDetection, hasFeature, isStreamFeatures } from "./xmpp/stream/featureDetection.js"
export type { IqHandler, IqHandlerCriteria, StanzaFilter, XMPPPluginAPI } from "./xmpp/XMPP.api.js"
export {
  type ClientMessage,
  type ClientMessageSource,
  createPlugin,
  type SendChatMessageOptions,
  XMPPClient,
  type XMPPClientOptions,
  type XMPPPlugin,
} from "./xmpp/XMPPClient.js"
export {
  type ConnectOptions,
  computeBackoffDelay,
  type ReconnectOptions,
  XMPPConnection,
  XMPPConnectionState,
} from "./xmpp/XMPPConnection.js"
export {
  BindError,
  type DefinedConditions,
  detectErrors,
  type ErrorType,
  parseStreamError,
  SASLError,
  StanzaError,
  StreamError,
} from "./xmpp/xmpp.errors.js"
