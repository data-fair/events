import type { DeviceRegistration, Notification } from '#types'

import https from 'node:https'
import * as webpush from 'web-push'
import dayjs from 'dayjs'
import Debug from 'debug'
import config from '#config'
import mongo from '#mongo'
import * as notificationsMetrics from '../notifications/metrics.js'
import * as metrics from './metrics.js'
import log from '@data-fair/lib-node/log.js'
import { publicLookup, resolvePublicAddress } from '@data-fair/lib-node/ssrf.js'
import { backoffMinutes } from '../shared/operations.ts'

const debug = Debug('webpush')

// the endpoint of a registration is chosen by the user, it must not reach a non public address
// web-push ignores agents that are not instances of https.Agent (the agents of lib-node are not)
// so we use a plain agent whose DNS lookup refuses non public addresses, IP literals are checked in pushToDevice
const pushAgent = new https.Agent({ keepAlive: true, lookup: publicLookup })

let pushState: undefined | { vapidKeys: webpush.VapidKeys, webPushOptions: webpush.RequestOptions }
export const init = async () => {
  let vapidKeys = (await mongo.secrets.findOne({ _id: 'vapid-keys' }))?.data as webpush.VapidKeys | undefined
  const newVapidKeys = !vapidKeys
  if (!vapidKeys) {
    vapidKeys = webpush.generateVAPIDKeys()
    await mongo.secrets.insertOne({ _id: 'vapid-keys', data: vapidKeys })
  }
  log.info('webpush initialized', { newVapidKeys, gcmApiKey: !!config.gcmAPIKey })

  const webPushOptions: webpush.RequestOptions = {
    vapidDetails: {
      subject: 'mailto:Koumoul <contact@koumoul.com>',
      publicKey: vapidKeys.publicKey,
      privateKey: vapidKeys.privateKey
    },
    gcmAPIKey: config.gcmAPIKey,
    agent: pushAgent,
    // an endpoint is chosen by the user, it must not keep a request pending forever
    timeout: 10000,
    TTL: 60 * 60 * 24 * 4 // push service should store the message for 4 days
  }
  pushState = { vapidKeys, webPushOptions }
}
export const getPushState = () => {
  if (!pushState) throw new Error('missing pushService.init call ?')
  return pushState
}

export const pushToDevice = async (notification: Notification, registration: DeviceRegistration) => {
  const { webPushOptions } = getPushState()
  const defaultPushNotif = config.defaultPushNotif[registration.type || 'webpush']
  const pushNotif: any = {
    ...notification,
    badge: config.theme.notificationBadge || (notification.origin + '/events/badge-72x72.png'),
    ...defaultPushNotif
  }
  delete pushNotif.recipient
  // errors are returned, not thrown, the caller inspects statusCode to disable or backoff the registration
  let error: any
  try {
    // the schema requires `keys` on the registration id but leaves its properties commented out,
    // so the generated type does not model it and a direct cast is not enough
    const pushSubscription = registration.id as unknown as webpush.PushSubscription
    // node does not call the lookup function for IP literals
    await resolvePublicAddress(new URL(pushSubscription.endpoint).hostname)
    await webpush.sendNotification(pushSubscription, JSON.stringify(pushNotif), webPushOptions)
  } catch (err: any) {
    error = err
    error.errorMsg = err.message
  }
  // no registration in the output: its keys let anyone push to the device
  debug('Send push notif', notification.recipient.id, registration.deviceName, pushNotif, error?.statusCode ?? error?.errorMsg)
  return error
}

export const push = async (notification: Notification, forceRegistrationIndex: number = -1) => {
  const ownerFilter = { 'owner.type': 'user', 'owner.id': notification.recipient.id }
  const pushSub = await mongo.pushSubscriptions.findOne(ownerFilter)
  if (!pushSub) return []
  const errors = []
  const logFields = { recipientId: notification.recipient.id }
  for (let i = 0; i < pushSub.registrations.length; i++) {
    const registration = pushSub.registrations[i]
    if (forceRegistrationIndex !== -1) {
      if (i !== forceRegistrationIndex) continue
    } else {
      if (registration.disabled) continue
      if (registration.disabledUntil) {
        if (registration.disabledUntil > dayjs().toISOString()) continue
      }
    }
    delete registration.disabledUntil
    notificationsMetrics.sentNotifications.inc({ output: 'device-' + registration.type })

    try {
      const error = await pushToDevice(notification, registration) as any
      if (error) {
        metrics.pushDeviceErrors.inc({ output: 'device-' + registration.type, statusCode: error.statusCode })
        errors.push(error)
        if (error.statusCode === 410) {
          log.info('a device registration has unsubscribed or expired, disable it', { code: 'push-registration-gone', ...logFields, deviceName: registration.deviceName })
          registration.disabled = 'gone' // cf https://developer.mozilla.org/fr/docs/Web/HTTP/Status/410
          delete registration.lastErrors
        } else {
          registration.lastErrors = registration.lastErrors || []
          registration.lastErrors.push(error?.statusCode ? error : error?.errorMsg)
          if (registration.lastErrors.length >= 10) {
            registration.disabled = 'errors'
            log.warn('a device registration returned too many errors, disable it', { code: 'push-registration-disabled', err: error, ...logFields, deviceName: registration.deviceName })
          } else {
            delete registration.disabled
            registration.disabledUntil = dayjs().add(backoffMinutes(registration.lastErrors.length), 'minute').toISOString()
            log.warn('a device registration returned an error, progressively backoff', { code: 'push-registration-error', err: error, ...logFields, deviceName: registration.deviceName, attempts: registration.lastErrors.length })
          }
        }
      } else {
        delete registration.lastErrors
        registration.lastSuccess = dayjs().toISOString()
      }
    } catch (err) {
      log.error('failed to push a notification to a device', { code: 'notif-push', err, ...logFields, notificationId: notification._id })
    }
  }
  await mongo.pushSubscriptions.updateOne(ownerFilter, { $set: { registrations: pushSub.registrations } })
  return errors
}
