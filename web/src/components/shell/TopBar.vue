<script setup lang="ts">
import { Menu, PanelLeftClose, PanelLeftOpen, Search } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import BanquetBell from '@/components/banquet/BanquetBell.vue'
import ApprovalBell from '@/components/inventory/ApprovalBell.vue'
import PropertySwitcher from '@/components/shell/PropertySwitcher.vue'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { LayoutMode } from '@/composables/useLayoutMode'
import { type ThemePreference, THEME_PREFERENCES, useTheme } from '@/composables/useTheme'
import { useNightAuditStatus } from '@/composables/useNightAuditStatus'
import { useVisibleNavigation } from '@/composables/useVisibleNavigation'
import { i18n, LOCALES, setLocale, t, type Locale } from '@/i18n'
import { cn } from '@/lib/utils'
import { activeNav } from '@/navigation'
import { useAuthStore } from '@/stores/auth'
import { usePropertyStore } from '@/stores/property'
import { formatBusinessDate, wallClock } from '@/utils/dates'
import { finderShortcut } from '@/utils/platform'
import { routeTitle } from '@/utils/routeTitle'

/**
 * The top bar, one row. On a laptop or a desktop: the menu button, where the person is, the finder (wide, it opens the quick finder), the property, the business day with the
 * state of night audit, and the menu of the person (account, language, theme, sign out). On a phone: the menu button, the title of the page, then the finder as an icon, the
 * business day in short and the person; the choice of the property is in the menu drawer.
 */
const props = defineProps<{ mode: LayoutMode; collapsed: boolean; canCollapse: boolean }>()
const emit = defineEmits<{ menu: []; search: []; signOut: []; toggleSidebar: [] }>()

const auth = useAuthStore()
const property = usePropertyStore()
const route = useRoute()
const nav = useVisibleNavigation()
const theme = useTheme()

const phone = computed(() => props.mode === 'drawer')
const locale = computed(() => i18n.global.locale.value)
const shortcut = finderShortcut()

// "Section / Page" of the current route; a page outside the menu (a detail page) shows the title of its route.
const crumbs = computed(() => {
  const hit = activeNav(route.path, nav.sections.value)
  if (!hit) return [routeTitle(route)].filter(Boolean)
  // a page under a menu item that names its own heading (a report) says that heading, not the item it hangs under
  const page = route.meta.titleKey && route.path !== hit.item.to ? routeTitle(route) : t(`nav.items.${hit.item.id}` as never)
  return [t(`nav.sections.${hit.section.id}` as never), page]
})

const local = computed(() => (property.clock ? wallClock(property.clock.property_local_time) : null))
const clockTitle = computed(() => {
  const c = property.clock
  if (!c || !local.value) return ''
  // the server's clock is UTC: written as a date and a time with its zone, never the raw RFC 3339 text
  const server = wallClock(c.server_time)
  const serverText = server ? `${formatBusinessDate(server.date)} ${server.time} UTC${server.offset === '+00:00' ? '' : server.offset}` : c.server_time
  return t('shell.clockTitle', { local: `${formatBusinessDate(local.value.date)} ${local.value.time}`, zone: c.timezone, server: serverText })
})
const businessDay = computed(() => (property.clock ? formatBusinessDate(property.clock.business_date) : ''))
const businessDayShort = computed(() => businessDay.value.replace(/ \d{4}$/, ''))

/** Overdue is always in words, in the colour of a warning, at every width; ready and later are a dot on a narrow bar and words from a wide one. */
const nightAudit = useNightAuditStatus({ navigation: true })
const audit = computed(() => {
  const state = nightAudit.state.value
  if (!state) return null // night audit is for who may run it
  const to = nightAudit.to.value
  if (state === 'overdue') return { state, to, text: t('shell.nightAuditOverdue'), short: t('shell.nightAuditOverdueShort'), dot: 'bg-warning' }
  // "ready" is only said when the audit can run now; with steps left it is amber and counts them, and the link goes to the first
  if (state === 'pending') {
    const text = t('shell.nightAuditPending', { n: nightAudit.pending.value })
    return { state, to, text, short: t('shell.nightAuditPendingShort', { n: nightAudit.pending.value }), dot: 'bg-warning' }
  }
  if (state === 'ready') return { state, to, text: t('shell.nightAuditReady'), short: t('shell.nightAuditReady'), dot: 'bg-success' }
  if (state === 'checking') return { state, to, text: t('shell.nightAuditChecking'), short: t('shell.nightAuditChecking'), dot: 'bg-muted-foreground' }
  return { state, to, text: t('shell.nightAuditNotYet'), short: t('shell.nightAuditNotYet'), dot: 'bg-muted-foreground' }
})

const initials = computed(() => {
  const words = auth.displayName.trim().split(/\s+/).filter(Boolean)
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? (words.at(-1)?.[0] ?? '') : '')).toUpperCase() || '?'
})

// ---- a phone: the title is in the bar only while the page's own heading (its h1) is not in sight; it says nothing twice
const bar = ref<HTMLElement | null>(null)
const headingInSight = ref(false)
let observer: IntersectionObserver | null = null
let retry: ReturnType<typeof setTimeout> | undefined

function stopWatchingHeading(): void {
  observer?.disconnect()
  observer = null
  clearTimeout(retry)
  headingInSight.value = false
}

/**
 * Watches the h1 of the page. It counts as out of sight once it goes under the bar, which is sticky: the top margin of the root is the negative height of the bar. The page (a route
 * that loads its view when it is asked for) may draw its heading after the bar looked, so it looks again a few times; no h1 (or no IntersectionObserver) leaves the title in the bar.
 */
function watchHeading(attempt = 0): void {
  stopWatchingHeading()
  if (!phone.value || typeof IntersectionObserver === 'undefined') return
  const h1 = document.querySelector('main h1')
  if (!h1) {
    if (attempt < 30) retry = setTimeout(() => watchHeading(attempt + 1), 100)
    return
  }
  headingInSight.value = true // until the observer says otherwise, so the title does not flash
  observer = new IntersectionObserver(
    (entries) => {
      const last = entries.at(-1)
      if (last) headingInSight.value = last.isIntersecting
    },
    { rootMargin: `-${bar.value?.offsetHeight || 56}px 0px 0px 0px` },
  )
  observer.observe(h1)
}
const titleShown = computed(() => phone.value && !headingInSight.value)
watch([() => route.fullPath, phone], () => void nextTick(() => watchHeading()), { immediate: true, flush: 'post' })
onBeforeUnmount(stopWatchingHeading)

const themeLabel: Record<ThemePreference, string> = { light: 'account.themeLight', dark: 'account.themeDark', system: 'account.themeSystem' }
</script>

<template>
  <header ref="bar" class="sticky top-0 z-30 flex h-14 items-center gap-3 pointer-coarse:gap-1 border-b border-border bg-card px-3 sm:px-4" data-testid="topbar">
    <Button v-if="!props.canCollapse" variant="ghost" size="icon" :aria-label="t('shell.openMenu')" data-testid="open-menu" @click="emit('menu')">
      <Menu />
    </Button>
    <Button
      v-else
      variant="ghost"
      size="icon"
      :aria-label="props.collapsed ? t('shell.expandMenu') : t('shell.collapseMenu')"
      data-testid="toggle-sidebar"
      @click="emit('toggleSidebar')"
    >
      <PanelLeftOpen v-if="props.collapsed" />
      <PanelLeftClose v-else />
    </Button>

    <!-- a phone: the title of the page -->
    <p v-if="titleShown" class="m-0 min-w-0 flex-1 truncate text-base font-semibold" data-testid="page-title">{{ crumbs.at(-1) }}</p>

    <!-- a laptop or a desktop: where the person is -->
    <nav v-else-if="!phone && crumbs.length" aria-label="Breadcrumb" class="hidden min-w-0 shrink truncate text-sm lg:block" data-testid="breadcrumb">
      <template v-for="(c, i) in crumbs" :key="i">
        <span v-if="i > 0" class="px-1 text-muted-foreground" aria-hidden="true">/</span>
        <span :class="i === crumbs.length - 1 ? 'font-semibold text-foreground' : 'text-muted-foreground'">{{ c }}</span>
      </template>
    </nav>

    <!-- the finder: a wide field that opens the quick finder; an icon on a phone -->
    <Button v-if="phone" variant="ghost" size="icon" :aria-label="t('shell.search')" data-testid="open-search" @click="emit('search')"><Search /></Button>
    <button
      v-else
      type="button"
      class="flex h-9 min-w-0 max-w-xl flex-1 cursor-pointer items-center gap-2 rounded-md border border-border bg-muted px-3 text-left text-sm text-muted-foreground hover:bg-accent"
      :aria-label="t('shell.search')"
      data-testid="open-search"
      @click="emit('search')"
    >
      <Search class="size-4 shrink-0" aria-hidden="true" />
      <span class="min-w-0 flex-1 truncate">{{ t('shell.searchPlaceholder') }}</span>
      <kbd class="hidden shrink-0 rounded border border-border bg-card px-1.5 text-[12px] text-muted-foreground sm:inline" data-testid="search-shortcut">{{ shortcut }}</kbd>
    </button>

    <div :class="cn('flex items-center gap-2 pointer-coarse:gap-1', 'ml-auto', phone && 'min-w-0')">
      <template v-if="property.hasProperties">
        <PropertySwitcher v-if="!phone" class="w-44 xl:w-52" />
        <component
          :is="audit ? RouterLink : 'div'"
          v-if="property.clock"
          v-bind="audit ? { to: audit.to } : {}"
          :class="
            cn(
              'inline-flex h-9 items-center whitespace-nowrap rounded-md border no-underline pointer-coarse:h-[44px]',
              phone ? 'min-w-0 shrink gap-1.5 px-2 text-xs' : 'gap-2 px-2.5 text-sm',
              audit?.state === 'overdue' ? 'border-status-noshow-line bg-status-noshow-bg text-status-noshow' : audit?.state === 'pending' ? 'border-warning/50 bg-warning/15 text-warning-text' : 'border-border bg-background text-foreground',
              audit && audit.state !== 'overdue' && 'hover:bg-accent',
            )
          "
          :title="clockTitle"
          data-testid="business-date"
        >
          <span v-if="audit" :class="cn('size-2 shrink-0 rounded-full', audit.dot)" aria-hidden="true" />
          <span v-if="phone" class="flex min-w-0 flex-col leading-tight">
            <strong>{{ businessDayShort }}</strong>
            <!-- the state of the audit under the date: the title of the page keeps the room it needs -->
            <span
              v-if="audit"
              :class="cn(audit.state === 'overdue' || audit.state === 'pending' ? 'truncate text-[12px] font-semibold' : 'text-xs sr-only xl:not-sr-only xl:text-muted-foreground')"
              :data-state="audit.state"
              :aria-label="audit.text"
              :title="audit.text"
              data-testid="night-audit-status"
            >{{ audit.short }}</span>
          </span>
          <template v-else>
            <span><span class="mr-1 hidden lg:inline">{{ t('shell.businessDate') }}</span><strong>{{ businessDay }}</strong></span>
            <span v-if="local && local.date !== property.clock.business_date" class="hidden text-muted-foreground xl:inline">· {{ t('shell.localTime') }} {{ formatBusinessDate(local.date) }} {{ local.time }}</span>
          </template>
          <span
            v-if="audit && !phone"
            :class="cn('text-xs', audit.state === 'overdue' || audit.state === 'pending' ? 'font-semibold' : 'sr-only xl:not-sr-only xl:text-muted-foreground')"
            :data-state="audit.state"
            data-testid="night-audit-status"
          >{{ audit.text }}</span>
        </component>
      </template>
      <RouterLink v-else-if="property.loaded && auth.isAdmin" to="/setup/properties/new" class="rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground no-underline" data-testid="no-property-link">
        {{ t('shell.noPropertyYet') }}
      </RouterLink>
      <span v-else-if="property.loaded" class="px-3 py-1.5 text-sm text-muted-foreground" data-testid="no-property-note">{{ t('shell.noProperty') }}</span>

      <BanquetBell />
      <ApprovalBell />
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <button
            type="button"
            class="grid size-9 pointer-coarse:size-[44px] shrink-0 cursor-pointer place-items-center rounded-full border-0 bg-foreground text-sm font-bold text-background focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            :aria-label="t('shell.accountMenu')"
            :title="auth.displayName"
            data-testid="user-menu"
          >{{ initials }}</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent class="w-64" data-testid="user-menu-content">
          <div class="px-2 py-1.5">
            <p class="m-0 truncate text-sm font-semibold" data-testid="user-name">{{ auth.displayName }}</p>
            <p class="m-0 truncate text-xs text-muted-foreground" data-testid="user-email">{{ auth.me?.user.email }}</p>
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem as-child>
            <RouterLink to="/account" data-testid="account-link">{{ t('shell.myAccount') }}</RouterLink>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{{ t('language.label') }}</DropdownMenuLabel>
          <DropdownMenuRadioGroup :model-value="locale" data-testid="language-switcher" @update:model-value="(v) => setLocale(String(v) as Locale)">
            <DropdownMenuRadioItem v-for="l in LOCALES" :key="l" :value="l" :data-testid="`language-${l}`">{{ t(`language.${l}` as never) }}</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{{ t('shell.theme') }}</DropdownMenuLabel>
          <DropdownMenuRadioGroup :model-value="theme.preference.value" data-testid="theme-menu" @update:model-value="(v) => theme.setPreference(String(v) as ThemePreference)">
            <DropdownMenuRadioItem v-for="p in THEME_PREFERENCES" :key="p" :value="p" :data-testid="`menu-theme-${p}`">{{ t(themeLabel[p] as never) }}</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem data-testid="sign-out" @select="emit('signOut')">{{ t('shell.signOut') }}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  </header>
</template>
