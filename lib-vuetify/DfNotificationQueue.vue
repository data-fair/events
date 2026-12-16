<template>
  <!-- Eager to prevent ARIA errors-->
  <v-menu
    :close-on-content-click="false"
    style="z-index: 2600; /* Higher than agent-chat's 2500 */"
    max-height="400"
    max-width="500"
    width="100%"
    eager
    @update:model-value="(open) => refresh(open ? 10 : 0)"
  >
    <template #activator="{ props }">
      <!-- no aria-haspopup: the popup is a list of notifications, not a menu.
           Vuetify's VMenu default sets aria-haspopup="menu" on the activator -->
      <v-btn
        v-bind="props"
        :aria-haspopup="undefined"
        :aria-label="countNew ? t('openNotificationListWithCount', { count: countNew }) : t('openNotificationList')"
        :title="t('openNotificationList')"
        stacked
      >
        <v-badge
          :model-value="!!countNew"
          :content="countNew"
          :label="t('newNotifications', { count: countNew })"
          color="warning"
        >
          <v-icon :icon="mdiBell" />
        </v-badge>
      </v-btn>
    </template>

    <template #default="{ isActive }">
      <v-card class="d-flex flex-column">
        <!-- remove the default role="list": its items are links, which breaks list/listitem semantics -->
        <v-list
          density="compact"
          class="py-0 overflow-y-auto"
          :role="undefined"
        >
          <v-list-item v-if="!session.state.user">
            {{ t('loginRequired.part1') }} <a
              :href="session.loginUrl()"
              class="simple-link"
            >{{ t('loginRequired.part2') }}</a> {{ t('loginRequired.part3') }}
          </v-list-item>
          <v-list-item v-else-if="!notifications.length">
            {{ t('noNotifications') }}
          </v-list-item>
          <v-list-item
            v-for="notif in notifications"
            v-else
            :key="notif._id"
            :href="notif.url"
            :value="notif._id"
            :active="notif.new"
            active-class="text-warning"
            lines="three"
          >
            <template #title>
              <span :title="notif.title">{{ notif.title }}</span>
            </template>
            <template #subtitle>
              {{ dayjs(notif.date).format('lll') }}
              <div v-if="notif.body">{{ notif.body }}</div>
            </template>

            <template
              v-if="notif.sender"
              #append
            >
              <owner-avatar :owner="notif.sender" />
            </template>
          </v-list-item>
        </v-list>
        <template v-if="notificationsPath && notifications.length">
          <v-divider />
          <v-card-actions>
            <v-btn
              :to="notificationsPath"
              variant="text"
              color="primary"
              block
              @click="isActive.value = false"
            >
              {{ t('seeAll') }}
            </v-btn>
          </v-card-actions>
        </template>
      </v-card>
    </template>
  </v-menu>
</template>

<script setup lang="ts">
import type { Emitter } from '@data-fair/lib-common-types/event/index.js'
import { ref, onMounted } from 'vue'
import { ofetch } from 'ofetch'
import OwnerAvatar from '@data-fair/lib-vuetify/owner-avatar.vue'
import useSession from '@data-fair/lib-vue/session.js'
import useLocaleDayjs from '@data-fair/lib-vue/locale-dayjs.js'
import useWS from '@data-fair/lib-vue/ws.js'
import { useI18n } from 'vue-i18n'
import { mdiBell } from '@mdi/js'

const { eventsUrl, notificationsPath } = defineProps<{
  eventsUrl: string
  /** route of the host that frames the notifications page of events, no link without it */
  notificationsPath?: string
}>()

const session = useSession()
const { dayjs } = useLocaleDayjs()
const { t } = useI18n()

type NotificationItem = {
  _id: string
  title: string
  date: string
  body?: string
  url?: string
  new?: boolean
  sender?: Emitter
}

type NotificationsRes = {
  results: NotificationItem[]
  count: number
  countNew: number
}

const notifications = ref<NotificationItem[]>([])
const countNew = ref(0)

async function refresh (size = 10) {
  if (!session.state.user) return
  const res = await ofetch<NotificationsRes>(`${eventsUrl}/api/notifications`, { query: { size } })
  if (size > 0) notifications.value = res.results
  countNew.value = res.countNew
}

onMounted(() => {
  refresh()
  const userId = session.state.user?.id
  const ws = useWS(eventsUrl + '/api/')
  if (ws && userId) {
    ws.subscribe<NotificationItem>(`user:${userId}:notifications`, (notif) => {
      notifications.value = [{ ...notif, new: true }, ...notifications.value]
      countNew.value += 1
    })
  }
})
</script>

<i18n lang="yaml">
  en:
    loginRequired:
      part1: You must
      part2: log in
      part3: to receive notifications.
    noNotifications: You have not received any notifications yet.
    openNotificationList: Open notification list
    openNotificationListWithCount: Open notification list, {count} new notification | Open notification list, {count} new notifications
    newNotifications: '{count} new notification | {count} new notifications'
    seeAll: See all the notifications

  fr:
    loginRequired:
      part1: Vous devez vous
      part2: connecter
      part3: pour recevoir des notifications.
    noNotifications: Vous n'avez pas encore reçu de notification.
    openNotificationList: Ouvrir la liste des notifications
    openNotificationListWithCount: Ouvrir la liste des notifications, {count} nouvelle notification | Ouvrir la liste des notifications, {count} nouvelles notifications
    newNotifications: '{count} nouvelle notification | {count} nouvelles notifications'
    seeAll: Voir toutes les notifications
</i18n>
