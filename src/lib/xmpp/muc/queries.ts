import { createElement as h } from "../../xml/createElement.js"
import { Namespaces } from "../namespaces.js"

export type MucSubSubscriptionType = "presence" | "messages" | "affiliations" | "subscribers" | "config" | "subject" | "system"
export type RoomAffiliation = "owner" | "admin" | "member" | "outcast"

export const getRoomsSubscriptions = () => {
  return h("subscriptions", { xmlns: Namespaces.MUCSUB })
}

export const subscribeToRoom = (nick?: string, nodes: MucSubSubscriptionType[] = ["messages"]) => {
  return h(
    "subscribe",
    { xmlns: Namespaces.MUCSUB, nick },
    nodes.map((node) => h("event", { node: `${Namespaces.MUCSUB_NODES}:${node}` }))
  )
}

export const unsubscribeFromRoom = () => {
  return h("unsubscribe", { xmlns: Namespaces.MUCSUB })
}
