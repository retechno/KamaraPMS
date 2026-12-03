<script setup lang="ts">
import { statusText } from '@/utils/status'
import { Printer } from 'lucide-vue-next'
import { computed, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { api } from '@/api/client'
import { fetchAll } from '@/api/paging'
import { ApiError } from '@/api/problem'
import type { Approval, ChargeCode, Company, Folio, FolioItem, FolioSummary, PaymentMethod, StayDetail } from '@/api/types'
import ApprovalDialog from '@/components/ApprovalDialog.vue'
import TransferDialog from '@/components/folio/TransferDialog.vue'
import OutletLockCard from '@/components/folio/OutletLockCard.vue'
import TransferredList from '@/components/folio/TransferredList.vue'
import DataTable, { type Column } from '@/components/app/DataTable.vue'
import type { RowAction } from '@/components/app/rowActions'
import EmptyState from '@/components/app/EmptyState.vue'
import ErrorNotice from '@/components/app/ErrorNotice.vue'
import CheckOutWizard from '@/components/CheckOutWizard.vue'
import OverpayNotice from '@/components/folio/OverpayNotice.vue'
import ShiftRequiredNotice from '@/components/app/ShiftRequiredNotice.vue'
import FormField from '@/components/app/FormField.vue'
import PageHeader from '@/components/app/PageHeader.vue'
import StatusBadge from '@/components/app/StatusBadge.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Combobox } from '@/components/ui/combobox'
import { NativeSelect } from '@/components/ui/native-select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Checkbox } from '@/components/ui/checkbox'
import { t } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import { routingText } from '@/utils/routing'
import { usePropertyStore } from '@/stores/property'
import { useSubscriptionStore } from '@/stores/subscription'
import { documentPath, openPdf } from '@/utils/documents'
import { createAttemptKey } from '@/utils/attemptKey'
import { newIdempotencyKey } from '@/utils/reservations'
import { folioDescription } from '@/utils/folioDescription'
import MoneyInput from '@/components/app/MoneyInput.vue'
import { formatPercent } from '@/utils/format'
import { formatQty } from '@/utils/inventory'
import { permissionName } from '@/utils/permissions'

const props = defineProps<{ id: string }>()
const auth = useAuthStore()
const property = usePropertyStore()

const folio = ref<Folio | null>(null)
const codes = ref<ChargeCode[]>([])
const companies = ref<Company[]>([])
const companiesDenied = ref(false)
const error = ref<ApiError | null>(null)
const dialogError = ref<ApiError | null>(null)
const notice = ref('')
// No answer from the server (the network dropped): a payment may have been recorded, anything else is for the person to check on the folio.
const lost = ref<'' | 'payment' | 'general'>('')
const busy = ref(false)
const open = ref<number | null>(null) // item whose components are shown

const METHODS: PaymentMethod[] = ['CASH', 'CARD', 'BANK_TRANSFER', 'OTHER', 'QRIS']
const charge = reactive({ codeId: 0, quantity: '1', unitPrice: '', description: '', stayId: 0 })
// The guests a charge on the master folio can be posted for: the rooms of the group that have a guest in them now.
const memberStays = ref<{ stayId: number; label: string }[]>([])
const payment = reactive({ amount: '', method: 'CASH' as PaymentMethod, reference: '' })
const adjust = reactive({ codeId: 0, amount: '', reason: '' })
const transfer = reactive({ companyId: 0, amount: '', reference: '' })
// A correction waiting for its reason and its approval.
type Pending =
  | { kind: 'adjust' }
  | { kind: 'reverse'; item: FolioItem }
  | { kind: 'void'; item: FolioItem }
  | { kind: 'refund'; item: FolioItem }
  | { kind: 'move'; item: FolioItem }
const pending = ref<Pending | null>(null)
// Transaction groups: a heading of the bill inside this folio, not a folio. ALL shows every line; the balance is always the balance of the whole folio.
const GROUPS = ['A', 'B', 'C', 'D'] as const
const shownGroup = ref<'ALL' | (typeof GROUPS)[number]>('ALL')
const printGroup = ref<'ALL' | (typeof GROUPS)[number]>('ALL')
// The methods the property allows for a refund (cash unless configured otherwise).
const refundMethods = computed(() => (property.current?.refund_methods?.length ? property.current.refund_methods : ['CASH']))
const correction = reactive({ reason: '', amount: '', method: '', reference: '', targetFolio: 0 })
// The other open folios of this reservation that belong to a stay: where a charge can move to.
const siblings = ref<FolioSummary[]>([])
const approving = ref(false)
// Transfers between folios (docs/architecture/30-group-folio.md, part B): the charges ticked, the filter by charge code, the corrections a transfer makes (hidden unless asked), the list of what left this folio.
const selected = ref<number[]>([])
const codeFilter = ref(0)
const showCorrections = ref(false)
const showTransferred = ref(false)
const transferOpen = ref<'items' | 'balance' | null>(null)
const transferredReload = ref(0)
// One key per attempt; it is kept while a request may have been lost and renewed once the server has answered.
const keys: Record<string, string> = {}
function keyFor(name: string): string {
  return (keys[name] ??= newIdempotencyKey())
}

const pid = computed(() => property.currentId)
const can = (p: string) => auth.can(p, pid.value)
const businessDate = computed(() => property.clock?.business_date ?? '')
const isOpen = computed(() => folio.value?.status === 'OPEN')
const subscription = useSubscriptionStore()
/** The lock for outlet charges belongs to a folio that can be charged by an outlet: an open folio of an in-house stay, or the master of a group (docs/architecture/34-pos.md 6.2). */
const showOutletLock = computed(
  () => !!folio.value && isOpen.value && subscription.has('POS') && (folio.value.folio_type === 'MASTER' || folio.value.stay_id !== null) && (can('folio.outlet_charge_open') || can('folio.read')),
)
const chargeCodes = computed(() => codes.value.filter((c) => c.is_active && c.charge_type !== 'ROOM' && c.charge_type !== 'TRANSFER'))
// An adjustment corrects what is already posted: only the charge codes that have something posted on this folio (the net
// of their charges, adjustments and reversals above zero). The server enforces it; this keeps the list honest.
const postedNet = computed(() => {
  const net = new Map<string, number>()
  for (const i of folio.value?.items ?? []) {
    if (!i.charge_code || !['CHARGE', 'ADJUSTMENT', 'REVERSAL'].includes(i.transaction_type)) continue
    net.set(i.charge_code, Number(((net.get(i.charge_code) ?? 0) + Number(i.net_amount)).toFixed(3)))
  }
  return net
})
const adjustCodes = computed(() => codes.value.filter((c) => c.is_active && (postedNet.value.get(c.code) ?? 0) > 0))
const adjustPosted = computed(() => {
  const code = codes.value.find((c) => c.id === adjust.codeId)
  return code ? (postedNet.value.get(code.code) ?? 0) : 0
})
const fieldError = (field: string) => error.value?.fieldMessage(field)

const base = () => ({ path: { propertyId: pid.value as number, id: Number(props.id) } })

async function load(): Promise<void> {
  const propertyId = pid.value
  if (propertyId === null || !can('folio.read')) return
  error.value = null
  try {
    const { data } = await api.GET('/api/v1/properties/{propertyId}/folios/{id}', { params: base() })
    folio.value = data ?? null
    codes.value = await fetchAll((cursor) => api.GET('/api/v1/properties/{propertyId}/charge-codes', { params: { path: { propertyId }, query: { limit: 200, cursor } } }))
    charge.codeId ||= chargeCodes.value[0]?.id ?? 0
    if (!adjustCodes.value.some((c) => c.id === adjust.codeId)) adjust.codeId = adjustCodes.value[0]?.id ?? 0
    await loadCompanies(propertyId)
    await loadSiblings(propertyId)
    await loadRouteNote(propertyId)
    await loadMemberStays(propertyId)
  } catch (e) {
    error.value = e instanceof ApiError ? e : null
  }
}

// The folio of a member of a group says where the room charges go, from the room of its stay (the master folio of the group, or the guest's own folio).
const routeNote = ref('')
async function loadRouteNote(propertyId: number): Promise<void> {
  routeNote.value = ''
  const f = folio.value
  if (!f || f.stay_id === null || f.reservation_id === null || f.folio_type !== 'GUEST' || !can('reservation.read')) return
  try {
    const stay = await api.GET('/api/v1/properties/{propertyId}/stays/{id}', { params: { path: { propertyId, id: f.stay_id } } })
    const line = stay.data?.line?.id
    if (!line) return
    const { data } = await api.GET('/api/v1/properties/{propertyId}/reservations/{id}/rooms/{lineId}/routing', { params: { path: { propertyId, id: f.reservation_id, lineId: line } } })
    routeNote.value = data && 'room' in data ? routingText(data) : ''
  } catch {
    routeNote.value = '' // a note: the folio itself still works
  }
}

async function loadMemberStays(propertyId: number): Promise<void> {
  memberStays.value = []
  const f = folio.value
  if (!f || f.folio_type !== 'MASTER' || !f.booking_group_id || f.status !== 'OPEN' || !can('reservation.read')) return
  try {
    const { data } = await api.GET('/api/v1/properties/{propertyId}/groups/{id}/routing', { params: { path: { propertyId, id: f.booking_group_id as number } } })
    memberStays.value = (data && Array.isArray(data.lines) ? data.lines : []).filter((l) => l.stay_id).map((l) => ({ stayId: l.stay_id as number, label: [l.room_number, l.guest_name].filter(Boolean).join(' · ') || l.confirmation_number }))
  } catch {
    memberStays.value = [] // the choice is an extra: the charge can still be posted
  }
}

async function loadSiblings(propertyId: number): Promise<void> {
  siblings.value = []
  const f = folio.value
  if (!f || f.status !== 'OPEN' || !can('folio.reverse') || f.reservation_id === null) return
  try {
    const { data } = await api.GET('/api/v1/properties/{propertyId}/folios', { params: { path: { propertyId }, query: { reservation_id: f.reservation_id, status: 'OPEN', limit: 50 } } })
    siblings.value = (data?.data ?? []).filter((s) => s.id !== f.id && s.stay_id !== null)
  } catch {
    siblings.value = [] // the move is an extra: the folio itself still works
  }
}

// The companies a folio can be transferred to. Picking one needs reservation.read or cityledger.read; a role that
// has only cityledger.transfer is told so instead of seeing an empty list.
async function loadCompanies(propertyId: number): Promise<void> {
  if (!can('cityledger.transfer') || folio.value?.status !== 'OPEN') return
  try {
    const all = await fetchAll((cursor) => api.GET('/api/v1/properties/{propertyId}/companies', { params: { path: { propertyId }, query: { limit: 200, cursor, active: true } } }))
    // a folio billed to a company can only be transferred to that company
    const payer = folio.value?.bill_to_company_id ?? null
    companies.value = payer === null ? all : all.filter((c) => c.id === payer)
    companiesDenied.value = false
    transfer.companyId = payer ?? (transfer.companyId || (all[0]?.id ?? 0))
  } catch (e) {
    companies.value = []
    companiesDenied.value = e instanceof ApiError && e.status === 403
  }
}

async function run(name: string, action: () => Promise<unknown>): Promise<boolean> {
  busy.value = true
  error.value = null
  notice.value = ''
  lost.value = ''
  try {
    await action()
    delete keys[name]
    if (name === 'payment') paymentAttempt.answered()
    await load()
    return true
  } catch (e) {
    error.value = e instanceof ApiError ? e : null
    if (e instanceof ApiError) {
      delete keys[name]
      if (name === 'payment') paymentAttempt.answered()
    } else {
      lost.value = name === 'payment' ? 'payment' : 'general'
    }
    return false
  } finally {
    busy.value = false
  }
}

const postCharge = () => run('charge', async () => {
  await api.POST('/api/v1/properties/{propertyId}/folios/{id}/charges', {
    params: { ...base(), header: { 'Idempotency-Key': keyFor('charge') } },
    body: { charge_code_id: charge.codeId, quantity: charge.quantity, unit_price: charge.unitPrice || undefined, description: charge.description || undefined, stay_id: charge.stayId > 0 ? charge.stayId : undefined },
  })
  charge.unitPrice = ''
  charge.description = ''
  charge.stayId = 0
  notice.value = t('folio.noticeCharge')
})

const paymentAttempt = createAttemptKey() // kept while the answer is lost, renewed when the server answered or the amount, method or reference changed
const postPayment = () => run('payment', async () => {
  await api.POST('/api/v1/properties/{propertyId}/folios/{id}/payments', {
    params: { ...base(), header: { 'Idempotency-Key': paymentAttempt.keyFor([payment.amount.trim(), payment.method, payment.reference.trim()]) } },
    body: { amount: payment.amount, payment_method: payment.method, reference_number: payment.reference || undefined },
  })
  payment.amount = ''
  payment.reference = ''
  notice.value = t('folio.noticePayment')
})

const postTransfer = () => run('transfer', async () => {
  await api.POST('/api/v1/properties/{propertyId}/folios/{id}/city-ledger-transfers', {
    params: { ...base(), header: { 'Idempotency-Key': keyFor('transfer') } },
    body: { company_id: transfer.companyId, amount: transfer.amount, reference_number: transfer.reference || undefined },
  })
  transfer.amount = ''
  transfer.reference = ''
  notice.value = t('folio.noticeTransfer')
})

const closeFolio = () => run('close', async () => {
  await api.POST('/api/v1/properties/{propertyId}/folios/{id}/close', { params: base(), body: { version: folio.value?.version ?? 0 } })
  notice.value = t('folio.noticeClosed')
})

function startAdjust(): void {
  correction.reason = adjust.reason
  pending.value = { kind: 'adjust' }
  dialogError.value = null
  approving.value = true
}

function startCorrection(kind: 'reverse' | 'void' | 'refund' | 'move', item: FolioItem): void {
  pending.value = { kind, item }
  correction.reason = ''
  correction.targetFolio = siblings.value[0]?.id ?? 0
  correction.amount = kind === 'refund' ? item.credit : ''
  correction.method = refundMethods.value[0] ?? 'CASH'
  correction.reference = ''
  dialogError.value = null
  approving.value = false
  error.value = null
}

function cancelCorrection(): void {
  pending.value = null
  approving.value = false
}

async function approve(approval: Approval): Promise<void> {
  const p = pending.value
  if (!p) return
  busy.value = true
  dialogError.value = null
  error.value = null
  try {
    const propertyId = pid.value as number
    if (p.kind === 'adjust') {
      await api.POST('/api/v1/properties/{propertyId}/folios/{id}/adjustments', {
        params: { ...base(), header: { 'Idempotency-Key': keyFor('adjust') } },
        body: { charge_code_id: adjust.codeId, amount: adjust.amount, reason: adjust.reason, approval },
      })
      adjust.amount = ''
      adjust.reason = ''
      notice.value = t('folio.noticeAdjust')
    } else if (p.kind === 'reverse') {
      await api.POST('/api/v1/properties/{propertyId}/folio-items/{id}/reverse', { params: { path: { propertyId, id: p.item.id } }, body: { reason: correction.reason, approval } })
      notice.value = t('folio.noticeReverse')
    } else if (p.kind === 'move') {
      await api.POST('/api/v1/properties/{propertyId}/folio-items/{id}/transfer', { params: { path: { propertyId, id: p.item.id } }, body: { folio_id: correction.targetFolio, reason: correction.reason, approval } })
      notice.value = t('folio.noticeMove')
    } else if (p.kind === 'void') {
      await api.POST('/api/v1/properties/{propertyId}/payments/{id}/void', { params: { path: { propertyId, id: p.item.payment_id as number } }, body: { reason: correction.reason, approval } })
      notice.value = t('folio.noticeVoid')
    } else {
      await api.POST('/api/v1/properties/{propertyId}/payments/{id}/refunds', {
        params: { path: { propertyId, id: p.item.payment_id as number }, header: { 'Idempotency-Key': keyFor(`refund-${p.item.id}`) } },
        body: {
          amount: correction.amount,
          reason: correction.reason,
          approval,
          payment_method: correction.method as PaymentMethod,
          ...(correction.reference.trim() ? { reference_number: correction.reference.trim() } : {}),
        },
      })
      delete keys[`refund-${p.item.id}`]
      notice.value = t('folio.noticeRefund')
    }
    delete keys.adjust
    pending.value = null
    approving.value = false
    await load()
  } catch (e) {
    if (e instanceof ApiError && e.fieldErrors.length) {
      // A field that was typed is refused (the amount, the reason, the method): back to the form, with the message under that field. The approval is asked again on the next submit.
      delete keys.adjust
      error.value = e
      approving.value = false
      if (p.kind === 'adjust') pending.value = null
    } else {
      // The dialog stays open with the reason, so a mistyped password can be retried.
      dialogError.value = e instanceof ApiError ? e : null
      if (e instanceof ApiError) delete keys.adjust
    }
  } finally {
    busy.value = false
  }
}

// A charge that can move to another folio: not one that was reversed, and never a line of the transfer code (it goes back with a return).
const transferable = (i: FolioItem): boolean => isOpen.value && can('folio.reverse') && i.transaction_type === 'CHARGE' && !i.reversed_by_item_id && i.charge_code !== 'TRF'
const transferableItems = computed(() => (folio.value?.items ?? []).filter(transferable))
const codesOnFolio = computed(() => {
  const seen = new Map<number, string>()
  for (const i of transferableItems.value) if (i.charge_code_id) seen.set(i.charge_code_id, i.charge_code ?? '')
  return [...seen].map(([id, code]) => ({ id, code })).sort((a, b) => a.code.localeCompare(b.code))
})
const toggleSelect = (i: FolioItem): void => {
  selected.value = selected.value.includes(i.id) ? selected.value.filter((x) => x !== i.id) : [...selected.value, i.id]
}
const selectedItems = computed(() => transferableItems.value.filter((i) => selected.value.includes(i.id)))
const selectVisible = (): void => {
  selected.value = [...new Set([...selected.value, ...shownItems.value.filter(transferable).map((i) => i.id)])]
}
// Every charge of one code is picked: the request names the code, so the server finds them all (after its locks) and nothing is missed.
const pickedByCode = computed(() => {
  if (codeFilter.value <= 0) return 0
  const all = transferableItems.value.filter((i) => i.charge_code_id === codeFilter.value)
  return all.length > 0 && selectedItems.value.length === all.length && all.every((i) => selected.value.includes(i.id)) ? codeFilter.value : 0
})
const transferTotal = computed(() => selectedItems.value.reduce((n, i) => n + Number(i.debit), 0))
function transferDone(message: string): void {
  transferOpen.value = null
  selected.value = []
  notice.value = message
  transferredReload.value++
  void load()
}
const transferText = (i: FolioItem): string => {
  const tr = i.transfer
  if (i.charge_code === 'TRF' && tr && !i.pos_bill) return tr.role === 'IN' ? t('folioTransfer.trfIn', { folio: tr.from.number }) : t('folioTransfer.trfOut', { folio: tr.to.number })
  return folioDescription(i.description, i.charge_code)
}

// A line of the transfer code TRF is never reversed or moved, and the copy a transfer made is not reversed: both go back with a return (from the folio the transfer left).
const isCopy = (i: FolioItem): boolean => i.transfer?.role === 'IN' && i.charge_code !== 'TRF'
// The lines that came here from another folio, counted by the folio they came from: one note for each, not one for each line.
const copyNotes = computed(() => {
  const by = new Map<number, { from: { id: number; number: string }; n: number }>()
  for (const i of shownItems.value) {
    if (!isCopy(i) || !i.transfer) continue
    const e = by.get(i.transfer.from.id) ?? { from: i.transfer.from, n: 0 }
    e.n++
    by.set(i.transfer.from.id, e)
  }
  return [...by.values()]
})
const frozen = (i: FolioItem): boolean => i.charge_code === 'TRF' || isCopy(i)
const reversible = (i: FolioItem) => isOpen.value && can('folio.reverse') && ['CHARGE', 'ADJUSTMENT'].includes(i.transaction_type) && i.business_date === businessDate.value && !i.reversed_by_item_id && !frozen(i)
const movable = (i: FolioItem) => isOpen.value && can('folio.reverse') && siblings.value.length > 0 && i.transaction_type === 'CHARGE' && !i.reversed_by_item_id && i.charge_code !== 'TRF'
const folioLabel = (f: FolioSummary): string => (f.folio_type === 'COMPANY' ? `${f.folio_number} · ${t('billingInstructions.company')}` : f.folio_number)
const voidable = (i: FolioItem) => isOpen.value && can('payment.void') && i.transaction_type === 'PAYMENT' && i.business_date === businessDate.value && !i.reversed_by_item_id
// A transfer to a company is settled by the company's receipt, never refunded (its description names the method).
const isTransfer = (i: FolioItem) => i.description.includes('(CITY_LEDGER)')
const refundable = (i: FolioItem) => isOpen.value && can('payment.refund') && i.transaction_type === 'PAYMENT' && !i.reversed_by_item_id && !isTransfer(i)
const dialogTitle = computed(() => {
  switch (pending.value?.kind) {
    case 'adjust': return t('folio.approveAdjust')
    case 'reverse': return t('folio.approveReverse')
    case 'void': return t('folio.approveVoid')
    case 'refund': return t('folio.approveRefund')
    case 'move': return t('folio.approveMove')
    default: return ''
  }
})

// The kind and the amount of the correction waiting for its approval, for the rule of the property: the amount of the line corrected (or the one typed).
const correctionKind = computed(() => {
  switch (pending.value?.kind) {
    case 'adjust': return 'FOLIO_ADJUSTMENT' as const
    case 'refund': return 'REFUND' as const
    case 'move': return 'FOLIO_TRANSFER' as const
    default: return 'FOLIO_REVERSAL' as const
  }
})
const unsigned = (v: string): string => v.replace(/^-/, '')
const correctionAmount = computed(() => {
  const p = pending.value
  if (!p) return undefined
  switch (p.kind) {
    case 'adjust': return unsigned(adjust.amount) || undefined
    case 'refund': return correction.amount || undefined
    case 'void': return p.item.credit
    default: return Number(p.item.debit) > 0 ? p.item.debit : p.item.credit
  }
})

const methodLabel = (m: string): string => t(`cashier.${m}` as never)
// The detail of a line: the price mode in words, the rate of a tax or a service charge without the zeros the server keeps ("10.0000" is "10%").
const priceModeText = (mode: string): string => (mode === 'INCLUSIVE' || mode === 'EXCLUSIVE' ? t(`folio.priceMode.${mode}`) : mode)
const ratePercent = (rate: string): string => formatPercent(rate.includes('.') ? rate.replace(/\.?0+$/, '') : rate)
const decimals = computed(() => property.current?.currency_decimals ?? 0)

// On a phone the table is cards (a table of eight columns is cut off at the right, where the amounts are): the description is the title, the date the line under it, the code the mark in the corner, and the group and the
// two amounts are lines with their names. The tick box of the selection is in the title there, and the buttons of a row are its actions (one main one and a menu).
const itemColumns = computed<Column<FolioItem>[]>(() => [
  ...(isOpen.value && can('folio.reverse') ? [{ key: 'select', label: '', hideOnMobile: true }] : []),
  { key: 'business_date', label: t('folio.date'), format: 'date' as const, card: 'secondary' as const },
  { key: 'description', label: t('folio.description'), card: 'primary' as const },
  { key: 'charge_code', label: t('folio.code'), card: 'badge' as const },
  { key: 'group_code', label: t('folio.group') },
  { key: 'debit', label: t('folio.debit'), align: 'right', class: 'tabular-nums', format: 'money' as const },
  { key: 'credit', label: t('folio.credit'), align: 'right', class: 'tabular-nums', format: 'money' as const },
  { key: 'actions', label: '', align: 'right' },
])
const itemActions = (i: FolioItem): RowAction[] => [
  ...(reversible(i) ? [{ key: `reverse-${i.id}`, label: t('folio.reverse'), primary: true, onSelect: () => startCorrection('reverse', i), testId: `reverse-${i.id}` }] : []),
  ...(movable(i) ? [{ key: `move-${i.id}`, label: t('folio.move'), onSelect: () => startCorrection('move', i), testId: `move-${i.id}` }] : []),
  ...(voidable(i) ? [{ key: `void-${i.id}`, label: t('folio.void'), primary: true, onSelect: () => startCorrection('void', i), testId: `void-${i.id}` }] : []),
  ...(refundable(i) ? [{ key: `refund-${i.id}`, label: t('folio.refund'), onSelect: () => startCorrection('refund', i), testId: `refund-${i.id}` }] : []),
  ...(i.payment_id && canPrint.value && pid.value !== null ? [{ key: `receipt-${i.id}`, label: t('folio.receipt'), onSelect: () => print(documentPath.receipt(pid.value as number, i.payment_id as number)), testId: `receipt-${i.id}` }] : []),
]

// The posting forms, one tab each, only for what the role may do. All forms stay in the page (hidden when not chosen).
const route = useRoute()
const postTab = ref(typeof route.query.tab === 'string' ? route.query.tab : '') // ?tab=payment opens that posting tab (the in-house list links to it)
const postTabs = computed(() => [
  ...(can('folio.post_charge') ? [{ value: 'charge', label: t('folio.tabCharge') }] : []),
  ...(can('payment.post') ? [{ value: 'payment', label: t('folio.tabPayment') }] : []),
  ...(can('cityledger.transfer') ? [{ value: 'transfer', label: t('folio.tabTransfer') }] : []),
  ...(can('folio.adjust') ? [{ value: 'adjust', label: t('folio.tabAdjust') }] : []),
])
const activeTab = computed(() => (postTabs.value.some((x) => x.value === postTab.value) ? postTab.value : (postTabs.value[0]?.value ?? '')))

// Check-out from the folio: the open folio of an in-house stay (the wizard of the stay page, the same rules and the same guard of the server). A balance that is not zero says so and leads to the payment tab.
const canCheckOut = computed(() => !!folio.value && isOpen.value && folio.value.stay_id !== null && can('frontdesk.checkout'))
const checkOutDetail = ref<StayDetail | null>(null)
const owes = computed(() => !!folio.value && Number(folio.value.balance) !== 0)
async function startCheckOut(): Promise<void> {
  const propertyId = pid.value
  const f = folio.value
  if (propertyId === null || !f || f.stay_id === null) return
  error.value = null
  try {
    const { data } = await api.GET('/api/v1/properties/{propertyId}/stays/{id}', { params: { path: { propertyId, id: f.stay_id } } })
    checkOutDetail.value = data && data.stay.status === 'OPEN' ? data : null
  } catch (e) {
    error.value = e instanceof ApiError ? e : null
  }
}
async function checkedOut(): Promise<void> {
  await load() // the folio is closed now; the wizard stays to say what was done
}
function takePaymentFirst(): void {
  postTab.value = 'payment'
}

const canPrint = computed(() => can('reservation.read')) // the document names the reservation and the guest

// What the table may show before the group chip is applied: the corrections of transfers are hidden unless asked for, and the code filter narrows it. The chips count these, so a number says how many rows it shows.
const baseItems = computed(() =>
  (folio.value?.items ?? []).filter((i) => (codeFilter.value <= 0 || i.charge_code_id === codeFilter.value) && (showCorrections.value || !i.transfer?.hidden)),
)
const shownItems = computed(() => baseItems.value.filter((i) => shownGroup.value === 'ALL' || i.group_code === shownGroup.value))
// The folios the charges of this one went to, when the table is empty only because the corrections of the transfers are hidden: "nothing was posted" would be wrong.
const movedAway = computed(() => {
  if (shownItems.value.length || showCorrections.value || codeFilter.value > 0 || shownGroup.value !== 'ALL') return []
  const seen = new Map<number, { id: number; number: string }>()
  for (const i of folio.value?.items ?? []) if (i.transfer?.hidden && i.transfer.role === 'OUT') seen.set(i.transfer.to.id, i.transfer.to)
  return [...seen.values()]
})
const groupCount = (g: string) => baseItems.value.filter((i) => i.group_code === g).length
// A reversal is shown with the line it reverses: it moves with it and is not moved alone.
const groupable = (i: FolioItem) => isOpen.value && can('folio.post_charge') && i.transaction_type !== 'REVERSAL'
const moveToGroup = (i: FolioItem, group: string) => run(`group-${i.id}`, async () => {
  await api.PATCH('/api/v1/properties/{propertyId}/folio-items/{id}/group', { params: { path: { propertyId: pid.value as number, id: i.id } }, body: { group_code: group as (typeof GROUPS)[number] } })
})

async function print(path: string): Promise<void> {
  error.value = null
  try {
    await openPdf(path)
  } catch (e) {
    error.value = e instanceof ApiError ? e : null
  }
}

watch(() => [pid.value, props.id], () => void load(), { immediate: true })
</script>

<template>
  <PageHeader :title="`${t('folio.title')}${folio ? ` ${folio.folio_number}` : ''}`">
    <template v-if="folio" #marks>
      <StatusBadge domain="record" :status="folio.status" data-testid="folio-status" />
      <Badge v-if="folio.folio_type === 'MASTER'" variant="outline" data-testid="folio-master">{{ t('groupMaster.masterFolioOf', { group: `${folio.booking_group_code} · ${folio.booking_group_name}` }) }}</Badge>
      <Badge v-if="folio.bill_to_company_name" variant="outline" data-testid="folio-company">{{ t('billingInstructions.folioFor', { company: folio.bill_to_company_name }) }}</Badge>
    </template>
    <template #actions>
      <Button v-if="folio && folio.reservation_id !== null" as-child variant="outline" size="sm">
        <RouterLink :to="`/reservations/${folio.reservation_id}`">{{ t('folio.reservation') }}</RouterLink>
      </Button>
      <Button v-else-if="folio && folio.booking_group_id !== null" as-child variant="outline" size="sm">
        <RouterLink :to="`/groups/${folio.booking_group_id}`" data-testid="group-link">{{ t('groupMaster.masterFolioOf', { group: folio.booking_group_code ?? '' }) }}</RouterLink>
      </Button>
      <Button as-child variant="outline" size="sm">
        <RouterLink to="/folios">{{ t('folio.foliosLink') }}</RouterLink>
      </Button>
    </template>
  </PageHeader>

  <ErrorNotice :error="error" :inline="!folio" />
  <p v-if="lost" class="alert warning" role="alert" data-testid="connection-lost">{{ t(lost === 'payment' ? 'folio.paymentLostFolio' : 'folio.connectionLost') }}</p>
  <p v-if="notice" class="notice" role="status" data-testid="notice">{{ notice }}</p>
  <p v-if="routeNote" class="notice" data-testid="route-note">{{ routeNote }}</p>
  <p v-if="folio && folio.folio_type === 'MASTER' && folio.status === 'OPEN' && Number(folio.balance) !== 0" class="muted" data-testid="master-close-hint">{{ t(Number(folio.balance) < 0 ? 'groupMaster.closeNeedsRefund' : 'groupMaster.closeNeedsZero', { balance: $money(folio.balance) }) }}</p>
  <p v-if="pid === null" class="muted">{{ t('folio.selectProperty') }}</p>
  <p v-else-if="!can('folio.read')" class="muted" data-testid="no-access">{{ t('folio.noAccess') }}</p>

  <template v-else-if="folio">
    <!-- the totals stay in view while the ledger scrolls -->
    <Card class="sticky top-[3.75rem] z-20 mb-4 flex flex-wrap items-center gap-x-8 gap-y-2 px-5 py-3" data-testid="summary">
      <div>
        <p class="m-0 text-xs text-muted-foreground">{{ t('folio.debit') }}</p>
        <p class="m-0 font-semibold tabular-nums"><span data-testid="debit">{{ $money(folio.totals.debit) }}</span></p>
      </div>
      <div>
        <p class="m-0 text-xs text-muted-foreground">{{ t('folio.credit') }}</p>
        <p class="m-0 font-semibold tabular-nums"><span data-testid="credit">{{ $money(folio.totals.credit) }}</span></p>
      </div>
      <div>
        <p class="m-0 text-xs text-muted-foreground">{{ t('folio.balance') }}</p>
        <p class="m-0 text-2xl font-semibold tabular-nums tracking-tight"><span data-testid="balance">{{ $money(folio.balance) }}</span></p>
      </div>
      <div class="ml-auto flex flex-wrap gap-2">
        <Button v-if="canCheckOut && !checkOutDetail" size="sm" data-testid="folio-checkout-open" @click="startCheckOut">{{ t('folio.checkOut') }}</Button>
        <Button v-if="isOpen && !folio.stay_id && (folio.folio_type === 'MASTER' ? can('folio.master_close') : can('folio.post_charge'))" variant="outline" size="sm" data-testid="close" :disabled="busy || (folio.folio_type === 'MASTER' && Number(folio.balance) !== 0)" @click="closeFolio">{{ t('folio.closeFolio') }}</Button>
        <RouterLink v-if="!isOpen && can('tax.invoice')" :to="{ path: '/tax/invoices', query: { source_type: 'FOLIO', id: String(folio.id) } }" class="inline-flex h-8 items-center rounded-md border border-border px-3 text-sm hover:bg-accent" data-testid="tax-invoice">{{ t('folio.taxInvoice') }}</RouterLink>
        <NativeSelect v-if="canPrint" v-model="printGroup" class="w-auto" name="print_group" data-testid="print-group" :aria-label="t('folio.printGroup')">
          <option value="ALL">{{ t('folio.groupAll') }}</option>
          <option v-for="g in GROUPS" :key="g" :value="g">{{ t('folio.groupN', { code: g }) }}</option>
        </NativeSelect>
        <Button v-if="canPrint && pid !== null" variant="outline" size="sm" data-testid="print-invoice" @click="print(documentPath.invoice(pid, folio.id, printGroup))">
          <Printer />{{ isOpen ? t('folio.printBill') : t('folio.printInvoice') }}
        </Button>
      </div>
    </Card>

    <div v-if="checkOutDetail" data-testid="folio-checkout">
      <p v-if="owes && isOpen" class="alert warning" role="status" data-testid="checkout-owes">
        {{ t('folio.checkOutOwes', { balance: $money(folio.balance) }) }}
        <Button v-if="can('payment.post')" type="button" variant="outline" size="sm" class="ml-2" data-testid="checkout-take-payment" @click="takePaymentFirst">{{ t('folio.tabPayment') }}</Button>
      </p>
      <CheckOutWizard :detail="checkOutDetail" @done="checkedOut" @paid="load" @cancel="checkOutDetail = null" />
    </div>

    <OutletLockCard v-if="showOutletLock" :folio-id="folio.id" :until-label="folio.folio_type === 'MASTER' ? t('outletLock.untilMasterCloses') : undefined" class="mb-4" data-testid="folio-outlet-lock" />

    <div class="mb-2 flex flex-wrap items-center gap-2" data-testid="group-filter" role="group" :aria-label="t('folio.groups')">
      <Button v-for="g in (['ALL', ...GROUPS] as const)" :key="g" size="sm" :variant="shownGroup === g ? 'default' : 'outline'" :data-testid="`group-${g}`" :aria-pressed="shownGroup === g" @click="shownGroup = g">
        {{ g === 'ALL' ? t('folio.groupAll') : t('folio.groupN', { code: g }) }}<span class="ml-1 text-xs opacity-70">{{ g === 'ALL' ? baseItems.length : groupCount(g) }}</span>
      </Button>
      <span v-if="shownGroup !== 'ALL'" class="text-sm text-muted-foreground" data-testid="group-note">{{ t('folio.groupNote', { code: shownGroup }) }}</span>
    </div>
    <div v-if="isOpen && can('folio.reverse')" class="mb-2 flex flex-wrap items-center gap-2" data-testid="transfer-bar">
      <NativeSelect v-model.number="codeFilter" class="w-auto" name="code_filter" data-testid="code-filter" :aria-label="t('folioTransfer.filterCode')">
        <option :value="0">{{ t('folioTransfer.allCodes') }}</option>
        <option v-for="c in codesOnFolio" :key="c.id" :value="c.id">{{ c.code }}</option>
      </NativeSelect>
      <Button type="button" variant="outline" size="sm" data-testid="select-visible" @click="selectVisible">{{ codeFilter > 0 ? t('folioTransfer.selectCode') : t('folioTransfer.selectAll') }}</Button>
      <span v-if="selectedItems.length" class="text-sm tabular-nums" data-testid="selection-summary">{{ t('folioTransfer.selected', { n: selectedItems.length, total: $money(String(transferTotal)) }) }}</span>
      <Button v-if="selectedItems.length" type="button" variant="ghost" size="sm" data-testid="clear-selection" @click="selected = []">{{ t('folioTransfer.clear') }}</Button>
      <Button type="button" size="sm" :disabled="!selectedItems.length" data-testid="transfer-items-open" @click="transferOpen = 'items'">{{ t('folioTransfer.transferButton') }}</Button>
      <Button type="button" variant="outline" size="sm" data-testid="transfer-balance-open" @click="transferOpen = 'balance'">{{ t('folioTransfer.transferBalanceButton') }}</Button>
      <label class="ml-auto inline-flex items-center gap-2 text-sm"><input v-model="showCorrections" type="checkbox" name="show_corrections" class="size-4 accent-primary" data-testid="show-corrections" />{{ t('folioTransfer.showCorrections') }}</label>
      <Button type="button" :variant="showTransferred ? 'default' : 'outline'" size="sm" :aria-pressed="showTransferred" data-testid="show-transferred" @click="showTransferred = !showTransferred">{{ t('folioTransfer.showTransferred') }}</Button>
    </div>
    <details v-if="copyNotes.length > 1" class="mb-2 text-sm text-muted-foreground" data-testid="copy-notes-summary">
      <summary class="cursor-pointer" data-testid="copy-notes-toggle">{{ t('folioTransfer.copyNoteMany', { n: copyNotes.reduce((n, c) => n + c.n, 0), folios: copyNotes.length }) }}</summary>
      <ul class="m-0 mt-1 grid max-h-64 list-none gap-1 overflow-y-auto p-0 pl-3" data-testid="copy-notes">
        <li v-for="c in copyNotes" :key="c.from.id" :data-testid="`copy-note-${c.from.id}`">
          <RouterLink :to="`/folios/${c.from.id}`" class="text-primary hover:underline">{{ c.from.number }}</RouterLink> · {{ t('folioTransfer.copyNoteLines', { n: c.n }) }}
        </li>
      </ul>
      <p class="m-0 mt-1 text-xs">{{ t('folioTransfer.copyNoteHow') }}</p>
    </details>
    <ul v-else-if="copyNotes.length" class="m-0 mb-2 grid list-none gap-1 p-0 text-sm text-muted-foreground" data-testid="copy-notes">
      <li v-for="c in copyNotes" :key="c.from.id" :data-testid="`copy-note-${c.from.id}`">
        {{ t('folioTransfer.copyNoteHead', { n: c.n }) }}
        <RouterLink :to="`/folios/${c.from.id}`" class="text-primary hover:underline">{{ c.from.number }}</RouterLink>.
        {{ t('folioTransfer.copyNoteTail', { folio: c.from.number }) }}
      </li>
    </ul>
    <TransferredList v-if="showTransferred" :folio-id="folio.id" :folio-number="folio.folio_number" :reload="transferredReload" @changed="transferDone" />
    <Card class="mb-4" data-testid="items">
      <DataTable
        :columns="itemColumns"
        :rows="shownItems"
        row-key="id"
        :row-test-id="(i) => `item-${i.id}`"
        :row-class="(i) => (i.reversed_by_item_id ? 'struck text-muted-foreground line-through' : undefined)"
        :is-expanded="(i) => open === i.id"
        :detail-test-id="(i) => `detail-${i.id}`"
        :caption="t('folio.title')"
        cards
        :row-actions="itemActions"
      >
        <template #cell-select="{ row: i }">
          <Checkbox
            v-if="transferable(i)" :model-value="selected.includes(i.id)" :aria-label="t('folioTransfer.pick')" :data-testid="`select-${i.id}`" @change="toggleSelect(i)"
          />
        </template>
        <template #cell-description="{ row: i, card }">
          <Checkbox
            v-if="card && transferable(i)" label-class="mr-2" :model-value="selected.includes(i.id)" :aria-label="t('folioTransfer.pick')" :data-testid="`select-${i.id}`" @change="toggleSelect(i)"
          />
          <button type="button" class="cursor-pointer border-0 bg-transparent p-0 text-left text-primary underline-offset-2 hover:underline" :data-testid="`toggle-${i.id}`" :aria-expanded="open === i.id" @click="open = open === i.id ? null : i.id">{{ transferText(i) }}</button>
          <div v-if="folio?.folio_type === 'MASTER' && (i.room_number || i.guest_name) && i.charge_code !== 'TRF'" class="text-xs text-muted-foreground" :data-testid="`whose-${i.id}`">
            {{ [i.room_number ? t('folioTransfer.room', { room: i.room_number }) : '', i.guest_name].filter(Boolean).join(' · ') }}
          </div>
          <small class="ml-1 text-muted-foreground">{{ i.charge_code === 'TRF' ? t('folioTransfer.trfType') : statusText(i.transaction_type) }}</small>
          <div v-if="i.pos_bill && (can('pos.order') || can('pos.cashier'))" class="text-xs text-muted-foreground" :data-testid="`pos-bill-${i.id}`">
            <RouterLink :to="`/pos/bills/${i.pos_bill.id}`" class="text-primary hover:underline" :aria-label="t('posBill.openBill', { outlet: i.pos_bill.outlet_name, bill: i.pos_bill.bill_number })">{{ t('posBill.viewDetails') }}</RouterLink>
          </div>
          <div v-if="i.transfer?.role === 'IN' && i.charge_code !== 'TRF'" class="text-xs text-muted-foreground" :data-testid="`from-${i.id}`">
            {{ t('folioTransfer.fromFolio') }}
            <RouterLink :to="`/folios/${i.transfer.from.id}`" class="text-primary hover:underline" :data-testid="`from-link-${i.id}`">{{ i.transfer.from.number }}</RouterLink><template v-if="i.transfer.from.room && folio?.folio_type !== 'MASTER'"> · {{ t('folioTransfer.room', { room: i.transfer.from.room }) }}</template>
            <template v-if="i.transfer.origin.id !== i.transfer.from.id"> · {{ t('folioTransfer.origin') }} <RouterLink :to="`/folios/${i.transfer.origin.id}`" class="text-primary hover:underline">{{ i.transfer.origin.number }}</RouterLink></template>
          </div>
          <div v-else-if="i.charge_code === 'TRF' && i.transfer && !i.pos_bill" class="text-xs text-muted-foreground" :data-testid="`trf-${i.id}`">
            <RouterLink :to="`/folios/${i.transfer.role === 'IN' ? i.transfer.from.id : i.transfer.to.id}`" class="text-primary hover:underline">{{ i.transfer.role === 'IN' ? i.transfer.from.number : i.transfer.to.number }}</RouterLink>
            <template v-if="(i.transfer.role === 'IN' ? i.transfer.from.room : i.transfer.to.room)"> · {{ t('folioTransfer.room', { room: i.transfer.role === 'IN' ? i.transfer.from.room : i.transfer.to.room }) }}</template>
          </div>
        </template>
        <template #cell-group_code="{ row: i }">
          <NativeSelect v-if="groupable(i)" class="w-auto" :model-value="i.group_code" :name="`group_${i.id}`" :data-testid="`item-group-${i.id}`" :aria-label="t('folio.group')" :disabled="busy" @update:model-value="moveToGroup(i, String($event))">
            <option v-for="g in GROUPS" :key="g" :value="g">{{ g }}</option>
          </NativeSelect>
          <span v-else :data-testid="`item-group-${i.id}`">{{ i.group_code }}</span>
        </template>
        <template #cell-debit="{ row: i }"><span :class="Number(i.debit) === 0 && 'text-muted-foreground'">{{ $money(i.debit) }}</span></template>
        <template #cell-credit="{ row: i }"><span :class="Number(i.credit) === 0 && 'text-muted-foreground'">{{ $money(i.credit) }}</span></template>
        <template #cell-actions="{ row: i }">
          <span class="inline-flex flex-wrap justify-end gap-1.5 no-underline">
            <Button v-if="reversible(i)" variant="outline" size="sm" :data-testid="`reverse-${i.id}`" @click="startCorrection('reverse', i)">{{ t('folio.reverse') }}</Button>
            <Button v-if="movable(i)" variant="outline" size="sm" :data-testid="`move-${i.id}`" @click="startCorrection('move', i)">{{ t('folio.move') }}</Button>
            <Button v-if="voidable(i)" variant="outline" size="sm" :data-testid="`void-${i.id}`" @click="startCorrection('void', i)">{{ t('folio.void') }}</Button>
            <Button v-if="refundable(i)" variant="outline" size="sm" :data-testid="`refund-${i.id}`" @click="startCorrection('refund', i)">{{ t('folio.refund') }}</Button>
            <Button v-if="i.payment_id && canPrint && pid !== null" variant="ghost" size="sm" :data-testid="`receipt-${i.id}`" @click="print(documentPath.receipt(pid, i.payment_id))">{{ t('folio.receipt') }}</Button>
          </span>
        </template>
        <template #detail="{ row: i }">
          <span class="text-sm text-muted-foreground">
            {{ t('folio.detailLine', { quantity: formatQty(i.quantity), unitPrice: $money(i.unit_price), mode: priceModeText(i.price_mode), net: $money(i.net_amount) }) }}<template v-if="i.reason"> · {{ i.reason }}</template>
          </span>
          <ul v-if="i.components.length" class="m-0 mt-1 list-disc pl-5 text-sm">
            <li v-for="c in i.components" :key="`${c.component_type}-${c.sequence}`">{{ t('folio.componentLine', { name: c.name, rate: ratePercent(c.rate), base: $money(c.base_amount), amount: $money(c.amount) }) }}</li>
          </ul>
        </template>
        <template #empty>
          <div v-if="movedAway.length" class="flex flex-col items-center gap-2 py-8 text-center text-sm" data-testid="all-moved">
            <p class="m-0 font-medium">{{ t('folioTransfer.allMoved') }}</p>
            <p class="m-0 text-muted-foreground">
              {{ t('folioTransfer.allMovedTo') }}
              <template v-for="(f, i) in movedAway" :key="f.id"><template v-if="i">, </template><RouterLink :to="`/folios/${f.id}`" class="text-primary hover:underline" :data-testid="`moved-to-${f.id}`">{{ f.number }}</RouterLink></template>
            </p>
            <div class="flex flex-wrap justify-center gap-2">
              <Button type="button" variant="outline" size="sm" data-testid="all-moved-show-corrections" @click="showCorrections = true">{{ t('folioTransfer.showCorrections') }}</Button>
              <Button type="button" variant="outline" size="sm" data-testid="all-moved-show-transferred" @click="showTransferred = true">{{ t('folioTransfer.showTransferred') }}</Button>
            </div>
          </div>
          <EmptyState v-else :description="t('emptyState.folioItems')" :title="t('folio.nothing')" data-testid="empty" />
        </template>
      </DataTable>
    </Card>

    <Card v-if="pending && pending.kind !== 'adjust' && !approving" class="mb-4 border-primary/50">
      <form novalidate data-testid="correction-form" @submit.prevent="approving = true">
        <CardHeader><CardTitle>{{ t(`folio.${pending.kind}` as never) }}: {{ folioDescription(pending.item.description, pending.item.charge_code) }}</CardTitle></CardHeader>
        <CardContent>
          <div class="grid gap-4 sm:grid-cols-2">
            <FormField v-if="pending.kind === 'refund'" :label="t('folio.amount')" :error="fieldError('amount')">
              <template #default="{ id, invalid }"><MoneyInput :id="id" v-model="correction.amount" name="refund_amount" :decimals="decimals" :aria-invalid="invalid" /></template>
            </FormField>
            <FormField v-if="pending.kind === 'refund'" :label="t('folio.refundBy')" :hint="t('folio.refundByHint')" :error="fieldError('payment_method')">
              <template #default="{ id }">
                <NativeSelect :id="id" v-model="correction.method" name="refund_method" data-testid="refund-method">
                  <option v-for="m in refundMethods" :key="m" :value="m">{{ methodLabel(m) }}</option>
                </NativeSelect>
              </template>
            </FormField>
            <FormField v-if="pending.kind === 'refund'" :label="t('folio.referenceOptional')" :error="fieldError('reference_number')">
              <template #default="{ id }"><Input :id="id" v-model="correction.reference" name="refund_reference" maxlength="100" /></template>
            </FormField>
            <FormField v-if="pending.kind === 'move'" :label="t('folio.moveTo')" :hint="t('folio.moveHint')" :error="fieldError('folio_id')">
              <template #default="{ id }">
                <NativeSelect :id="id" v-model.number="correction.targetFolio" name="move_folio" data-testid="move-folio">
                  <option v-for="s in siblings" :key="s.id" :value="s.id">{{ folioLabel(s) }}</option>
                </NativeSelect>
              </template>
            </FormField>
            <FormField :label="t('folio.reason')" :error="fieldError('reason')">
              <template #default="{ id, invalid }"><Input :id="id" v-model="correction.reason" name="reason" maxlength="500" :aria-invalid="invalid" /></template>
            </FormField>
          </div>
          <div class="mt-4 flex justify-end gap-2">
            <Button type="button" variant="outline" @click="cancelCorrection">{{ t('common.cancel') }}</Button>
            <Button type="submit" :disabled="!correction.reason.trim()">{{ t('folio.continueApproval') }}</Button>
          </div>
        </CardContent>
      </form>
    </Card>

    <ApprovalDialog :kind="correctionKind" :amount="correctionAmount" v-if="approving && pending" :title="dialogTitle" :busy="busy" :error="dialogError" @approve="approve" @cancel="cancelCorrection" />
    <TransferDialog
      v-if="transferOpen" :key="transferOpen" :folio="folio" :items="selectedItems" :code-id="pickedByCode || undefined" :tab="transferOpen" @done="transferDone" @close="transferOpen = null"
    />

    <Tabs v-if="isOpen && postTabs.length" :model-value="activeTab" @update:model-value="postTab = String($event)">
      <TabsList data-testid="post-tabs">
        <TabsTrigger v-for="tb in postTabs" :key="tb.value" :value="tb.value" :data-testid="`tab-${tb.value}`">{{ tb.label }}</TabsTrigger>
      </TabsList>

      <TabsContent value="charge" force-mount :class="activeTab !== 'charge' && 'hidden'">
        <Card v-if="can('folio.post_charge')">
          <form novalidate data-testid="charge-form" @submit.prevent="postCharge">
            <CardHeader><CardTitle>{{ t('folio.postChargeTitle') }}</CardTitle></CardHeader>
            <CardContent>
              <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <FormField :label="t('folio.chargeCode')" :error="fieldError('charge_code_id')">
                  <template #default="{ id }">
                    <Combobox :id="id" v-model="charge.codeId" name="charge_code" :options="[...chargeCodes.map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` }))]" />
                  </template>
                </FormField>
                <FormField :label="t('folio.quantity')" :error="fieldError('quantity')">
                  <template #default="{ id, invalid }"><Input :id="id" v-model="charge.quantity" name="quantity" inputmode="decimal" :aria-invalid="invalid" /></template>
                </FormField>
                <FormField :label="t('folio.unitPrice')" :error="fieldError('unit_price')">
                  <template #default="{ id, invalid }"><Input :id="id" v-model="charge.unitPrice" name="unit_price" inputmode="decimal" :aria-invalid="invalid" /></template>
                </FormField>
                <FormField :label="t('folio.description')">
                  <template #default="{ id }"><Input :id="id" v-model="charge.description" name="description" /></template>
                </FormField>
                <FormField v-if="memberStays.length" :label="t('groupMaster.chargeFor')" :error="fieldError('stay_id')">
                  <template #default="{ id }">
                    <NativeSelect :id="id" v-model.number="charge.stayId" name="charge_stay" data-testid="charge-stay">
                      <option :value="0">{{ t('groupMaster.chargeForNone') }}</option>
                      <option v-for="m in memberStays" :key="m.stayId" :value="m.stayId">{{ m.label }}</option>
                    </NativeSelect>
                  </template>
                </FormField>
              </div>
              <div class="mt-4 flex justify-end"><Button type="submit" :disabled="busy">{{ t('folio.postCharge') }}</Button></div>
            </CardContent>
          </form>
        </Card>
      </TabsContent>

      <TabsContent value="payment" force-mount :class="activeTab !== 'payment' && 'hidden'">
        <Card v-if="can('payment.post')">
          <form novalidate data-testid="payment-form" @submit.prevent="postPayment">
            <CardHeader><CardTitle>{{ t('folio.takePaymentTitle') }}</CardTitle></CardHeader>
            <CardContent>
              <div class="grid gap-4 sm:grid-cols-3">
                <FormField :label="t('folio.amount')" :error="fieldError('amount')">
                  <template #default="{ id, invalid }"><Input :id="id" v-model="payment.amount" name="amount" inputmode="decimal" :aria-invalid="invalid" /></template>
                </FormField>
                <FormField :label="t('folio.method')">
                  <template #default="{ id }">
                    <NativeSelect :id="id" v-model="payment.method" name="payment_method">
                      <option v-for="m in METHODS" :key="m" :value="m">{{ methodLabel(m) }}</option>
                    </NativeSelect>
                  </template>
                </FormField>
                <FormField :label="t('folio.reference')">
                  <template #default="{ id }"><Input :id="id" v-model="payment.reference" name="reference" /></template>
                </FormField>
              </div>
              <ShiftRequiredNotice class="mt-4" :method="payment.method" />
              <OverpayNotice v-if="folio" class="mt-4" :balance="folio.balance" :amount="payment.amount" />
              <div class="mt-4 flex justify-end"><Button type="submit" :disabled="busy">{{ t('folio.postPayment') }}</Button></div>
            </CardContent>
          </form>
        </Card>
      </TabsContent>

      <TabsContent value="transfer" force-mount :class="activeTab !== 'transfer' && 'hidden'">
        <Card v-if="can('cityledger.transfer')">
          <form novalidate data-testid="transfer-form" @submit.prevent="postTransfer">
            <CardHeader><CardTitle>{{ t('folio.transferTitle') }}</CardTitle></CardHeader>
            <CardContent>
              <p v-if="companiesDenied" class="m-0 text-sm text-muted-foreground" data-testid="transfer-denied">{{ t('folio.transferDenied', { cityLedger: permissionName('cityledger.read'), reservations: permissionName('reservation.read') }) }}</p>
              <p v-else-if="!companies.length" class="m-0 text-sm text-muted-foreground" data-testid="transfer-none">{{ t('folio.transferNone') }}</p>
              <div v-else class="grid gap-4 sm:grid-cols-3">
                <FormField :label="t('folio.company')" :error="fieldError('company_id')">
                  <template #default="{ id }">
                    <Combobox :id="id" v-model="transfer.companyId" name="transfer_company" :options="[...companies.map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` }))]" />
                  </template>
                </FormField>
                <FormField :label="t('folio.transferAmount', { balance: $money(folio?.balance) })" :error="fieldError('amount')">
                  <template #default="{ id, invalid }"><Input :id="id" v-model="transfer.amount" name="transfer_amount" inputmode="decimal" :aria-invalid="invalid" /></template>
                </FormField>
                <FormField :label="t('folio.transferReference')">
                  <template #default="{ id }"><Input :id="id" v-model="transfer.reference" name="transfer_reference" /></template>
                </FormField>
              </div>
              <div v-if="companies.length" class="mt-4 flex justify-end"><Button type="submit" :disabled="busy">{{ t('folio.transferButton') }}</Button></div>
            </CardContent>
          </form>
        </Card>
      </TabsContent>

      <TabsContent value="adjust" force-mount :class="activeTab !== 'adjust' && 'hidden'">
        <Card v-if="can('folio.adjust')">
          <form novalidate data-testid="adjust-form" @submit.prevent="startAdjust">
            <CardHeader>
              <CardTitle>{{ t('folio.adjustTitle') }}</CardTitle>
              <p class="m-0 text-sm text-muted-foreground">{{ t('folio.adjustHint') }}</p>
            </CardHeader>
            <CardContent>
              <p v-if="!adjustCodes.length" class="m-0 text-sm text-muted-foreground" data-testid="adjust-nothing">{{ t('folio.adjustNothing') }}</p>
              <div v-else class="grid gap-4 sm:grid-cols-3">
                <FormField :label="t('folio.chargeCode')" :hint="t('folio.adjustPosted', { net: $money(adjustPosted) })" :error="fieldError('charge_code_id')">
                  <template #default="{ id }">
                    <Combobox :id="id" v-model="adjust.codeId" name="adjust_code" :options="[...adjustCodes.map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` }))]" />
                  </template>
                </FormField>
                <FormField :label="t('folio.adjustAmount')" :error="fieldError('amount')">
                  <template #default="{ id, invalid }"><Input :id="id" v-model="adjust.amount" name="adjust_amount" inputmode="decimal" :aria-invalid="invalid" /></template>
                </FormField>
                <FormField :label="t('folio.reason')" :error="fieldError('reason')">
                  <template #default="{ id, invalid }"><Input :id="id" v-model="adjust.reason" name="adjust_reason" maxlength="500" :aria-invalid="invalid" /></template>
                </FormField>
              </div>
              <div v-if="adjustCodes.length" class="mt-4 flex justify-end"><Button type="submit" variant="outline" :disabled="busy || !adjust.amount || !adjust.reason.trim()">{{ t('folio.continueApproval') }}</Button></div>
            </CardContent>
          </form>
        </Card>
      </TabsContent>
    </Tabs>
  </template>
</template>
