import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ApiClient } from '../support/api'
import { USER_PASSWORD } from '../support/env'
import { addDays, Factories, type Guest } from '../support/factories'
import { ROLES, type SeedState, type UserKey } from '../support/state'

/**
 * The hotel of the user guide's pictures: the world of setup (the property E2E with 50 rooms, the rate plan RO and a user per desk),
 * renamed and filled with Indonesian guests, so every picture shows a believable front desk. Built once at the start of the docs run
 * (docs-screenshots.spec.ts, test "dunia"), on the database pms_e2e that scripts/e2e.sh made new.
 *
 * Every date is counted from the opening business day of setup (yesterday), never written in.
 *  - Yesterday: two companies whose guests stayed for a meeting and left the same evening, with their invoices (terms 0, so they are overdue
 *    today); one of them paid on account, without saying which invoice (the receipt waits to be allocated). The hotel becomes PKP; six guests
 *    check in, two pay by card (the acquirer settles them today), one buys souvenirs with VAT and has room service charged to the room.
 *    The night audit closes yesterday, so the business date is today.
 *  - Today: the souvenir guest checks out (a closed folio for the tax invoice, and a POS charge whose room has left), the receptionist Yuni has
 *    a shift open on drawer FO3 (another cashier's shift; it also holds the night audit), the arrivals of today wait at the desk, one booking
 *    arriving today is still a draft (a warning of the night audit), and a platform operator and a second tenant exist for the console.
 */
export const DOCS_WORLD = new URL('../.state/docs-world.json', import.meta.url)

export interface Booking { id: number; confirmation: string; lineId: number; guest: Guest; room?: string }
export interface InHouse extends Booking { stayId: number; stayNumber: string; folioId: number; room: string }
export interface CityLedgerCompany { id: number; code: string; name: string; invoices: string[]; receipt?: string }

export interface DocsWorld {
  propertyName: string
  /** The opening business day of setup (the day before the run): the day the guests in house arrived. Every date of the pictures is counted from it. */
  openingDate: string
  businessDate: string
  /** The first month of the fixed asset register (pms-seed assets imported its opening balances as at the end of the month before it), YYYY-MM-01. */
  registerFrom: string
  /** Did the night audit of the start move the business date to today (false: the day of setup is still open and the top bar says the audit is late). */
  audited: boolean
  rudi: Guest // books a room through the screen (membuat-reservasi)
  arrivals: { budi: Booking; dewi: Booking; rizky: Booking }
  future: { fitri: Booking; hendra: Booking; yusuf: Booking }
  /** Arrives today and was never confirmed: a warning of the night audit (a draft whose day has come). */
  draft: Booking
  inHouse: { siti: InHouse; agus: InHouse; made: InHouse; putri: InHouse; lina: InHouse; andreas: InHouse }
  /** Stayed last night, bought souvenirs with VAT, had room service charged to the room and checked out today: a closed folio. */
  departed: InHouse & { posBillId: number; posBillNumber: string }
  /** What the acquirer pays out today for the card payments of yesterday (one transfer for all of them): the payments, and the net of the fee rule. */
  cardPayout: { count: number; gross: number; net: number }
  /** Its invoices of yesterday are overdue; nothing paid. */
  debtor: CityLedgerCompany
  /** Paid both its invoices of yesterday with one transfer recorded on account: the receipt waits to be allocated. */
  prepaid: CityLedgerCompany
  /** The shift the receptionist left open (drawer FO3). */
  otherShift: { id: number; number: string; drawer: string; cashier: string }
  /** The platform operator of the console (its authenticator is enrolled at the first sign-in, by the flow) and the tenant of its pictures. */
  operator: { email: string; password: string; name: string }
  otherTenant: { code: string; name: string }
}

export const PROPERTY_NAME = 'Hotel Kamara Ubud'

/** An example role and user of the guide: the front office manager who approves rate changes (no seeded role holds the approval permissions). */
export const MANAGER = { email: 'bagus.wicaksono@hotelkamara.example', fullName: 'Bagus Wicaksono', role: 'Manajer Front Office' }
const MANAGER_PERMISSIONS = [
  'reservation.read', 'reservation.update', 'guest.read', 'frontdesk.rate_change', 'folio.read', 'folio.adjust', 'correction.approve',
  'reservation.override_rate', 'reservation.override_rate_approve', 'reservation.complimentary', 'reservation.complimentary_approve',
  'reservation.restriction_approve', 'report.view',
]

/**
 * The people of the hotel in the pictures: the users and roles of setup carry test names ("Admin E2E", "Kevin Kasir", "E2E Resepsionis").
 * The docs world renames them (the first names stay: the pages of the guide name some of them). The e-mail addresses of setup stay, the logins use them.
 */
export const STAFF: Record<UserKey, { fullName: string; role?: string; description?: string }> = {
  admin: { fullName: 'Dian Paramitha' },
  frontdesk: { fullName: 'Rina Marlina', role: 'Resepsionis', description: 'Reservasi, check-in, check-out, dan kas front office' },
  supervisor: { fullName: 'Sari Wulandari', role: 'Supervisor front office', description: 'Koreksi folio, persetujuan, dan shift kasir semua kasir' },
  cashier: { fullName: 'Kevin Saputra', role: 'Kasir front office', description: 'Pembayaran dan shift kasir' },
  housekeeping: { fullName: 'Hana Safitri', role: 'Housekeeping', description: 'Status kebersihan dan inspeksi kamar' },
  accounting: { fullName: 'Andi Firmansyah', role: 'Akuntan', description: 'Jurnal, utang usaha, bank, pajak, dan anggaran' },
  pos: { fullName: 'Putu Ariani', role: 'Kasir outlet', description: 'Pesanan, pembayaran bill, dan layar dapur' },
  invHead: { fullName: 'Hadi Susanto', role: 'Kepala departemen', description: 'Persetujuan permintaan tingkat departemen' },
  invApprover: { fullName: 'Gita Puspita', role: 'Penyetuju gudang', description: 'Persetujuan permintaan persediaan' },
  invCost: { fullName: 'Citra Maharani', role: 'Cost control', description: 'Pemeriksaan biaya permintaan pembelian' },
  invFinal: { fullName: 'Fajar Ramadhan', role: 'Persetujuan akhir', description: 'Persetujuan akhir pembelian dan permintaan barang' },
}

const PEOPLE = {
  budi: ['Budi', 'Santoso', '+62 812 3456 7801'], dewi: ['Dewi', 'Lestari', '+62 813 2211 4402'], rizky: ['Rizky', 'Hidayat', '+62 857 1100 2203'],
  fitri: ['Fitri', 'Handayani', '+62 812 7788 9904'], hendra: ['Hendra', 'Gunawan', '+62 811 3344 5505'], yusuf: ['Yusuf', 'Maulana', '+62 878 6655 4406'],
  siti: ['Siti', 'Rahmawati', '+62 812 9900 1107'], agus: ['Agus', 'Pratama', '+62 813 5566 7708'], made: ['Made', 'Wirawan', '+62 819 2233 4409'],
  putri: ['Putri', 'Anggraini', '+62 812 4455 6610'], lina: ['Lina', 'Kusuma', '+62 821 7788 1111'], andreas: ['Andreas', 'Wijaya', '+62 811 9988 7712'],
  rudi: ['Rudi', 'Hartono', '+62 812 6677 8813'], wulan: ['Wulan', 'Permatasari', '+62 812 3300 4414'], yoga: ['Yoga', 'Aditya', '+62 813 8800 1215'],
  // the guests of the companies, yesterday
  wayan: ['Wayan', 'Arta', '+62 361 224 1016'], ketut: ['Ketut', 'Sumerta', '+62 812 3800 1717'],
  nyoman: ['Nyoman', 'Sudira', '+62 813 3700 1818'], kadek: ['Kadek', 'Ayu Lestari', '+62 819 3600 1919'],
} as const
type Person = keyof typeof PEOPLE

/** The companies of yesterday (terms 0: what they owe is due the day it is invoiced). */
const DEBTOR = { code: 'NDEO', name: 'CV Nusa Dua Event Organizer', contact_name: 'Bapak Komang Arsana', email: 'keuangan@nusaduaevent.example', phone: '+62 361 771 200' }
const PREPAID = { code: 'TMK', name: 'PT Tirta Mas Konsultan', contact_name: 'Bapak Gede Suarjana', email: 'ap@tirtamas.example', phone: '+62 361 234 567' }

/** The platform operator of the console pictures and the tenant shown there (made with pms-admin, as the guide says: there is no screen for operators). */
const OPERATOR = { email: 'dimas.prasetyo@kamarapms.example', name: 'Dimas Prasetyo', password: 'Dukungan-Kamara-2026!' }
/** The clerk user and role of `pms-seed assets` (cmd/pms-seed/assets_disposals.go: demoClerkEmail, demoClerkRole) and what they are called in the pictures. */
const ASSET_CLERK = {
  email: 'staf.aset@demo.test', fullName: 'Bayu Kurniawan',
  seedRole: 'Staf aset (demo)', role: 'Staf aset', description: 'Mengajukan pelepasan aset; persetujuan oleh orang lain',
}
const OTHER_TENANT = { code: 'SGR', name: 'PT Segara Resort' }

export function readWorld(): DocsWorld {
  return JSON.parse(readFileSync(DOCS_WORLD, 'utf8')) as DocsWorld
}

/** A command of bin/e2e/pms-admin (scripts/e2e.sh builds it), on the database of the run. */
function pmsAdmin(args: string[], env: Record<string, string> = {}): string {
  const bin = process.env.E2E_BIN
  const exe = process.env.E2E_EXE ?? (process.platform === 'win32' ? '.exe' : '')
  const [cmd, argv] = bin ? [`${bin}/pms-admin${exe}`, args] : ['go', ['run', './cmd/pms-admin', ...args]]
  return execFileSync(cmd, argv, {
    cwd: fileURLToPath(new URL('../../../', import.meta.url)),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...env, PMS_DATABASE_URL: process.env.PMS_E2E_DATABASE_URL ?? 'postgres://pms:pms@localhost:55432/pms_e2e?sslmode=disable' },
    timeout: 120_000,
  })
}

export async function buildWorld(api: ApiClient, seed: SeedState): Promise<DocsWorld> {
  const data = new Factories(api, seed)
  const P = data.P
  await api.patch(P, { name: PROPERTY_NAME, address: 'Jl. Raya Ubud No. 18', city: 'Gianyar', phone: '+62 361 975 000' })
  await ensureTaxes(api, P)
  await ensureManager(api, seed)
  await renameStaff(api, seed)
  // the acquirer of the EDC: 2.5% of a card payment and VAT 11% on it, paid out the next day. Before any payment: a payment keeps the rule of its day
  const rules = (await api.get<{ data: { payment_method: string }[] }>(`${P}/bank/card-fee-rules`)).data
  if (!rules.some((r) => r.payment_method === 'CARD')) {
    await api.post(`${P}/bank/card-fee-rules`, { payment_method: 'CARD', mdr_rate: '2.5', vat_rate: '11', settlement_days: 1, effective_from: await data.businessDate() })
  }

  const guests = {} as Record<Person, Guest>
  for (const [key, [first, last, phone]] of Object.entries(PEOPLE) as [Person, readonly [string, string, string]][]) {
    guests[key] = await data.guest({ first_name: first, last_name: last, phone, email: `${first}.${last.replaceAll(' ', '')}@contoh.example`.toLowerCase() })
  }

  // the room types in the order of pms-seed: STD, SUP, DLX, STE
  const type = (code: string) => seed.roomTypes.find((t) => t.code === code)?.id ?? seed.roomTypes[0]!.id
  const used = new Set<number>()

  /** The free room with the lowest number of the type (the same rooms every run), made clean. */
  async function room(typeId: number, arrival: string, departure: string): Promise<{ id: number; number: string }> {
    const free = (await api.get<{ data: { room_id: number; room_number: string; housekeeping_status: string }[] }>(`${P}/availability/rooms`, { room_type_id: typeId, arrival, departure })).data
      .filter((r) => !used.has(r.room_id))
      .sort((a, b) => a.room_number.localeCompare(b.room_number, 'en', { numeric: true }))
    const r = free[0]
    if (!r) throw new Error(`no free room of type ${typeId} for ${arrival}..${departure}`)
    used.add(r.room_id)
    await data.makeClean(r.room_id, r.housekeeping_status)
    return { id: r.room_id, number: r.room_number }
  }

  async function book(who: Person, o: { arrival: string; nights: number; typeCode: string; assign?: boolean; confirm?: boolean; adults?: number; source?: string; companyId?: number }): Promise<Booking> {
    const departure = addDays(o.arrival, o.nights)
    const typeId = type(o.typeCode)
    const r = o.assign === false || o.confirm === false ? undefined : await room(typeId, o.arrival, departure)
    const res = await api.post<{ id: number; confirmation_number: string; rooms: { id: number }[] }>(`${P}/reservations`, {
      guest_id: guests[who].id, source: o.source ?? 'PHONE', confirm: o.confirm ?? true, company_id: o.companyId,
      rooms: [{ room_type_id: typeId, rate_plan_id: seed.ratePlanId, arrival_date: o.arrival, departure_date: departure, adult_count: o.adults ?? 2, ...(r ? { room_id: r.id } : {}) }],
    })
    return { id: res.id, confirmation: res.confirmation_number, lineId: res.rooms[0]!.id, guest: guests[who], room: r?.number }
  }

  async function checkIn(b: Booking, roomId: number): Promise<InHouse> {
    const full = await api.get<{ version: number }>(`${P}/reservations/${b.id}`)
    const out = await api.post<{ stay: { id: number; stay_number: string }; folio: { id: number }; stay_room: { room_number: string } }>(
      `${P}/reservations/${b.id}/rooms/${b.lineId}/check-in`, { version: full.version, guest_id: b.guest.id, adult_count: 2, room_id: roomId })
    return { ...b, stayId: out.stay.id, stayNumber: out.stay.stay_number, folioId: out.folio.id, room: out.stay_room.room_number }
  }

  async function stayFor(who: Person, arrival: string, nights: number, typeCode: string, companyId?: number): Promise<InHouse> {
    const departure = addDays(arrival, nights)
    const r = await room(type(typeCode), arrival, departure)
    const res = await api.post<{ id: number; confirmation_number: string; rooms: { id: number }[] }>(`${P}/reservations`, {
      guest_id: guests[who].id, source: 'EMAIL', confirm: true, company_id: companyId,
      rooms: [{ room_type_id: type(typeCode), rate_plan_id: seed.ratePlanId, arrival_date: arrival, departure_date: departure, adult_count: 2, room_id: r.id }],
    })
    return checkIn({ id: res.id, confirmation: res.confirmation_number, lineId: res.rooms[0]!.id, guest: guests[who], room: r.number }, r.id)
  }

  /** Pays what the check-out still asks (by card, on the EDC of the desk) and checks the guest out. */
  async function checkOut(s: InHouse, slip: string): Promise<void> {
    const pv = await api.get<{ folios: { folio_id: number; due: string }[] }>(`${P}/stays/${s.stayId}/check-out/preview`)
    for (const f of pv.folios) {
      if (Number(f.due) > 0) await api.post(`${P}/folios/${f.folio_id}/payments`, { amount: f.due, payment_method: 'CARD', reference_number: slip })
    }
    const st = await data.stay(s.stayId)
    await api.post(`${P}/stays/${s.stayId}/check-out`, { version: st.stay.version, confirm_early_departure: false })
  }

  /** The night audit of the business date (nothing may hold it: the world leaves nothing open). */
  async function audit(): Promise<boolean> {
    const bd = await data.businessDate()
    const preview = await api.get<{ can_run: boolean; blockers: unknown }>(`${P}/night-audit/preview`)
    if (!preview.can_run) {
      console.warn(`[docs] the night audit of ${bd} cannot run, the pictures keep that day open: ${JSON.stringify(preview.blockers).slice(0, 600)}`)
      return false
    }
    await api.post(`${P}/night-audit/run`, { business_date: bd })
    return true
  }

  /** A company whose two meeting guests stayed on the business date and left the same evening, each stay invoiced to the company. */
  async function companyWithInvoices(c: typeof DEBTOR, stays: [Person, string, string][]): Promise<CityLedgerCompany> {
    const company = await api.post<{ id: number; code: string; name: string }>(`${P}/companies`, { ...c, credit_limit: '25000000', payment_terms_days: 0 })
    const invoices: string[] = []
    for (const [who, amount, note] of stays) {
      const day = await data.businessDate()
      const s = await stayFor(who, day, 1, 'STD', company.id)
      await data.postCharge(s.folioId, 'RESTAURANT', amount, note)
      const balance = (await data.folio(s.folioId)).balance
      await api.post(`${P}/folios/${s.folioId}/city-ledger-transfers`, { company_id: company.id, amount: balance, reference_number: `PO-${c.code}-${s.room}` })
      await checkOut(s, `EDC-BCA-${s.room}`)
      const candidates = (await api.get<{ data: { payment_id: number; invoiceable: boolean }[] }>(`${P}/city-ledger/accounts/${company.id}/invoice-candidates`)).data
      const inv = await api.post<{ invoice_number: string }>(`${P}/city-ledger/accounts/${company.id}/invoices`, {
        payment_ids: candidates.filter((x) => x.invoiceable).map((x) => x.payment_id), notes: `${note}, ${guests[who].first_name} ${guests[who].last_name}`,
      })
      invoices.push(inv.invoice_number)
    }
    return { id: company.id, code: company.code, name: company.name, invoices }
  }

  // --- yesterday (the opening day of setup): the meeting guests of two companies, invoiced; one company pays on account
  const yesterday = await data.businessDate()
  const debtor = await companyWithInvoices(DEBTOR, [['wayan', '450000', 'Rapat koordinasi acara'], ['ketut', '320000', 'Makan malam tim acara']])
  const prepaid = await companyWithInvoices(PREPAID, [['nyoman', '380000', 'Rapat evaluasi proyek'], ['kadek', '275000', 'Makan siang rapat']])
  const owed = await api.get<{ balance: string }>(`${P}/city-ledger/accounts/${prepaid.id}`)
  const receipt = await api.post<{ receipt: { receipt_number: string } }>(`${P}/city-ledger/accounts/${prepaid.id}/receipts`, {
    amount: owed.balance, payment_method: 'BANK_TRANSFER', reference_number: `TRF-TMK-${yesterday.slice(5, 7)}${yesterday.slice(8, 10)}`,
  })
  prepaid.receipt = receipt.receipt.receipt_number

  // --- the hotel is PKP from yesterday on; the guests who are in house when the desk opens
  await becomePkp(api, P, yesterday)
  const siti = await stayFor('siti', yesterday, 3, 'SUP')
  const agus = await stayFor('agus', yesterday, 2, 'STD')
  const made = await stayFor('made', yesterday, 3, 'DLX')
  const putri = await stayFor('putri', yesterday, 1, 'STD')
  const lina = await stayFor('lina', yesterday, 1, 'SUP')
  const yoga = await stayFor('yoga', yesterday, 1, 'STD')
  await data.postCharge(putri.folioId, 'RESTAURANT', '185000', 'Makan malam di restoran')
  // two deposits by card: the acquirer pays them out to the bank today (08-keuangan-back-office/settlement-kartu.md)
  for (const [s, amount, slip] of [[siti, '1500000', 'EDC-BCA-004512'], [lina, '800000', 'EDC-BCA-004513']] as const) {
    await api.post(`${P}/folios/${s.folioId}/payments`, { amount, payment_method: 'CARD', reference_number: slip })
  }
  // souvenirs with VAT, and dinner from room service charged to the room
  await data.postCharge(yoga.folioId, 'SOUVENIR', '420000', 'Kain endek dan kopi Kintamani')
  const posBill = await roomServiceToRoom(api, P, yoga)

  // --- the night audit closes yesterday: the business date becomes today
  const audited = await audit()
  const today = await data.businessDate()
  // the acquirer pays out every card payment of yesterday in one transfer today (what it keeps is the fee rule's)
  const expected = (await api.get<{ lines: { journal_date: string; amount: string; expected_net: string }[] }>(`${P}/bank/card-settlements/expected`, { account_key: 'CARD' })).lines
    .filter((l) => l.journal_date === yesterday)
  const cardPayout = { count: expected.length, gross: expected.reduce((n, l) => n + Number(l.amount), 0), net: Math.round(expected.reduce((n, l) => n + Number(l.expected_net), 0)) }
  // the rooms the audit marked dirty stay dirty: the room status pages show them

  // --- today
  await checkOut(yoga, 'EDC-BCA-004588')
  const departed = { ...yoga, posBillId: posBill.id, posBillNumber: posBill.number }
  const andreas = await stayFor('andreas', today, 2, 'STD')
  const budi = await book('budi', { arrival: today, nights: 2, typeCode: 'DLX' })
  const dewi = await book('dewi', { arrival: today, nights: 3, typeCode: 'SUP' })
  const rizky = await book('rizky', { arrival: today, nights: 1, typeCode: 'STD', assign: false })
  const draft = await book('wulan', { arrival: today, nights: 2, typeCode: 'SUP', confirm: false, source: 'EMAIL' })
  const fitri = await book('fitri', { arrival: addDays(today, 3), nights: 2, typeCode: 'DLX', assign: false })
  const hendra = await book('hendra', { arrival: addDays(today, 7), nights: 3, typeCode: 'SUP', confirm: false })
  const yusuf = await book('yusuf', { arrival: addDays(today, 5), nights: 2, typeCode: 'STD' })

  // the receptionist of the morning opened drawer FO3 and went home without closing it
  await ensureReceptionist(api, seed)
  const yuni = await ApiClient.login(RECEPTIONIST.email, USER_PASSWORD)
  const shift = await yuni.post<{ id: number; shift_number?: string; number?: string; drawer: string }>(`${P}/cashier/shifts`, { drawer: 'FO3', opening_float: '500000' })
  const otherShift = { id: shift.id, number: shift.shift_number ?? shift.number ?? '', drawer: 'FO3', cashier: RECEPTIONIST.fullName }

  const register = await api.get<{ register_from?: string | null }>(`${P}/assets/depreciation`)
  if (!register.register_from) throw new Error('pms-seed assets did not start the fixed asset register')

  ensureOperator()

  const world: DocsWorld = {
    propertyName: PROPERTY_NAME, openingDate: yesterday, businessDate: today, registerFrom: register.register_from, audited, rudi: guests.rudi,
    arrivals: { budi, dewi, rizky }, future: { fitri, hendra, yusuf }, draft,
    inHouse: { siti, agus, made, putri, lina, andreas }, departed, cardPayout, debtor, prepaid, otherShift,
    operator: OPERATOR, otherTenant: OTHER_TENANT,
  }
  writeFileSync(DOCS_WORLD, JSON.stringify(world, null, 2))
  return world
}

async function ensureManager(api: ApiClient, seed: SeedState): Promise<void> {
  const roles = (await api.get<{ data: { id: number; name: string }[] }>('/roles')).data
  const role = roles.find((r) => r.name === MANAGER.role) ?? (await api.post<{ id: number }>('/roles', { name: MANAGER.role, description: 'Menyetujui perubahan tarif dan koreksi front office', permissions: MANAGER_PERMISSIONS }))
  const users = await api.all<{ email: string }>('/users')
  if (!users.some((u) => u.email.toLowerCase() === MANAGER.email)) {
    await api.post('/users', { email: MANAGER.email, full_name: MANAGER.fullName, password: USER_PASSWORD, grants: [{ property_id: seed.propertyId, role_id: role.id }] })
  }
}

/** A second receptionist (the role of Rina): her shift is the one another cashier left open. */
const RECEPTIONIST = { email: 'yuni.astuti@hotelkamara.example', fullName: 'Yuni Astuti' }

async function ensureReceptionist(api: ApiClient, seed: SeedState): Promise<void> {
  const users = await api.all<{ email: string }>('/users')
  if (users.some((u) => u.email.toLowerCase() === RECEPTIONIST.email)) return
  const roles = (await api.get<{ data: { id: number; name: string }[] }>('/roles')).data
  const role = roles.find((r) => r.name === STAFF.frontdesk.role) ?? roles.find((r) => r.name === ROLES.frontdesk.name)
  if (!role) throw new Error('the role of the receptionist is missing')
  await api.post('/users', { email: RECEPTIONIST.email, full_name: RECEPTIONIST.fullName, password: USER_PASSWORD, grants: [{ property_id: seed.propertyId, role_id: role.id }] })
}

/** The users and roles of setup under the names of the hotel's staff (STAFF). */
async function renameStaff(api: ApiClient, seed: SeedState): Promise<void> {
  const users = await api.all<{ id: number; email: string; full_name: string }>('/users')
  const roles = (await api.get<{ data: { id: number; name: string }[] }>('/roles')).data
  for (const [key, staff] of Object.entries(STAFF) as [UserKey, (typeof STAFF)[UserKey]][]) {
    const user = users.find((u) => u.email.toLowerCase() === seed.users[key].email.toLowerCase())
    if (user && user.full_name !== staff.fullName) await api.patch(`/users/${user.id}`, { full_name: staff.fullName })
    if (key === 'admin' || !staff.role) continue
    const role = roles.find((r) => r.name === ROLES[key].name)
    if (role) await api.patch(`/roles/${role.id}`, { name: staff.role, description: staff.description })
  }
  // the clerk of the fixed asset demo (pms-seed assets) asks for the sale that waits for an approver: a person's name in the pictures, not "(demo)"
  const clerk = users.find((u) => u.email.toLowerCase() === ASSET_CLERK.email)
  if (clerk && clerk.full_name !== ASSET_CLERK.fullName) await api.patch(`/users/${clerk.id}`, { full_name: ASSET_CLERK.fullName })
  const clerkRole = roles.find((r) => r.name === ASSET_CLERK.seedRole)
  if (clerkRole) await api.patch(`/roles/${clerkRole.id}`, { name: ASSET_CLERK.role, description: ASSET_CLERK.description })
}

/**
 * The hotel is PKP from the given day (it must not be before the business date: an earlier start needs an approval), and sells souvenirs
 * with VAT 11%: the folio of a guest who bought some can be given a tax invoice (08-keuangan-back-office/pajak-dan-faktur.md).
 */
async function becomePkp(api: ApiClient, P: string, from: string): Promise<void> {
  const settings = await api.get<{ history: { effective_from: string }[] }>(`${P}/tax/settings`)
  if (settings.history.some((h) => h.effective_from >= from)) {
    console.warn(`[docs] the tax status already changes on or after ${from}: the hotel of the pictures stays as it is`)
  } else {
    await api.post(`${P}/tax/settings`, {
      effective_from: from, is_pkp: true, npwp: '01.234.567.8-901.000', pkp_number: 'PEM-00123/WPJ.17/KP.0303/2019', pkp_confirmed_on: '2019-03-12',
      input_vat_treatment: 'CREDITABLE', signer_name: STAFF.admin.fullName, signer_title: 'General Manager',
    })
  }
  const taxes = (await api.get<{ data: { id: number; code: string }[] }>(`${P}/taxes`)).data
  const vat = taxes.find((t) => t.code === 'PPN') ?? (await api.post<{ id: number }>(`${P}/taxes`, { code: 'PPN', name: 'PPN', rate: '11', tax_on_service: false, tax_kind: 'VAT', gl_account_code: '2420' }))
  const codes = (await api.get<{ data: { id: number; code: string }[] }>(`${P}/charge-codes`)).data
  const souvenir = codes.find((c) => c.code === 'SOUVENIR') ?? (await api.post<{ id: number }>(`${P}/charge-codes`, {
    code: 'SOUVENIR', name: 'Suvenir dan oleh-oleh', charge_type: 'OTHER', price_mode: 'EXCLUSIVE', gl_account_code: '4590',
  }))
  await api.put(`${P}/charge-codes/${souvenir.id}/rules`, { taxes: [{ tax_id: vat.id, sequence: 1 }], service_charges: [] })
}

/**
 * Dinner from room service of the restaurant (Teratai), charged to the room of the guest: the folio is opened for the restaurant first,
 * as the desk does (03-kasir-dan-pembayaran/membuka-folio-untuk-outlet.md).
 */
async function roomServiceToRoom(api: ApiClient, P: string, s: InHouse): Promise<{ id: number; number: string }> {
  type Product = { id: number; name: string; option_groups?: { min_select: number }[]; prices?: unknown[] }
  const outlets = (await api.get<{ data: { id: number; name: string; allow_room_charge?: boolean }[] }>(`${P}/pos/outlets`, { active: true })).data
  const outlet = outlets.find((o) => /teratai/i.test(o.name)) ?? outlets.find((o) => o.allow_room_charge)
  if (!outlet) throw new Error('pms-seed pos made no outlet that charges to rooms')
  const lock = await api.get<{ version: number }>(`${P}/folios/${s.folioId}/outlet-lock`)
  await api.put(`${P}/folios/${s.folioId}/outlet-lock`, { limit_amount: '1500000', valid_mode: 'UNTIL_CLOSE', outlet_ids: [outlet.id], version: lock.version })
  const catalog = await api.get<{ products: Product[] }>(`${P}/pos/outlets/${outlet.id}/catalog`)
  const simple = catalog.products.filter((p) => !(p.option_groups ?? []).some((g) => g.min_select > 0) && (p.prices?.length ?? 1) > 0)
  const picks = [simple.find((p) => /ayam|bebek|ikan|nasi/i.test(p.name)) ?? simple[0], simple.find((p) => /teh|kopi|jus|es /i.test(p.name)) ?? simple[1]].filter((p): p is Product => !!p)
  const bill = await api.post<{ id: number; bill_number: string }>(`${P}/pos/outlets/${outlet.id}/bills`, { client_uuid: randomUUID(), order_type: 'ROOM_SERVICE', target_stay_id: s.stayId, customer_name: `${s.guest.first_name} ${s.guest.last_name}` })
  for (const p of picks) await api.post(`${P}/pos/bills/${bill.id}/lines`, { client_uuid: randomUUID(), product_id: p.id, quantity: '1' })
  await api.post(`${P}/pos/bills/${bill.id}/send`, { client_uuid: randomUUID() })
  const full = await api.get<{ totals: { payable: string } }>(`${P}/pos/bills/${bill.id}`)
  await api.post(`${P}/pos/bills/${bill.id}/pay`, { payments: [{ method: 'ROOM', amount: full.totals.payable, stay_id: s.stayId }] })
  return { id: bill.id, number: bill.bill_number }
}

/** The operator of the console and a second tenant on the platform (pms-admin, as the guide says: operators have no screen). */
function ensureOperator(): void {
  if (!pmsAdmin(['list-operators']).includes(OPERATOR.email)) {
    pmsAdmin(['create-operator', '-email', OPERATOR.email, '-name', OPERATOR.name, '-password-env', 'DOCS_OPERATOR_PW'], { DOCS_OPERATOR_PW: OPERATOR.password })
  }
  if (!/^PRO\s/m.test(pmsAdmin(['list-plans']))) {
    pmsAdmin(['create-plan', '-code', 'PRO', '-name', 'Profesional', '-modules', 'HOUSEKEEPING,ACCOUNTING', '-price', '1500000', '-currency', 'IDR', '-period-months', '1', '-max-rooms', '120', '-max-users', '40'])
  }
  try {
    pmsAdmin(['show-tenant', '-code', OTHER_TENANT.code])
  } catch {
    pmsAdmin(['create-tenant', '-code', OTHER_TENANT.code, '-name', OTHER_TENANT.name, '-timezone', 'Asia/Makassar'])
  }
}

/**
 * The taxes most hotels in Indonesia charge, when the guide's setup pictures did not make them: the hotel tax PB1 (PBJT) 10% on top of a service charge
 * of 10%, on the room (ROOM, not ROOM_EXEMPT) and on the restaurant and the minibar. A new property has neither (its charge codes are made without tax).
 */
export async function ensureTaxes(api: ApiClient, P: string): Promise<void> {
  const taxes = (await api.get<{ data: { id: number; code: string }[] }>(`${P}/taxes`)).data
  const services = (await api.get<{ data: { id: number; code: string }[] }>(`${P}/service-charges`)).data
  const pb1 = { name: 'Pajak hotel dan restoran (PB1)', rate: '10', tax_on_service: true, tax_kind: 'LOCAL', gl_account_code: '2410' }
  const found = taxes.find((t) => t.code === 'PB1')
  // the demo POS data may have made PB1 already (as a restaurant tax without an account): the pictures show the hotel's own
  if (found) await api.patch(`${P}/taxes/${found.id}`, { ...pb1, is_active: true })
  const tax = found ?? (await api.post<{ id: number }>(`${P}/taxes`, { code: 'PB1', ...pb1 }))
  const svc = services.find((s) => s.code === 'SC') ?? (await api.post<{ id: number }>(`${P}/service-charges`, { code: 'SC', name: 'Biaya layanan', rate: '10', gl_account_code: '2430' }))
  const codes = (await api.get<{ data: { id: number; code: string; charge_type: string }[] }>(`${P}/charge-codes`, { active: true })).data
  for (const c of codes.filter((c) => ['ROOM', 'RESTAURANT', 'MINIBAR'].includes(c.code))) {
    const cur = await api.get<{ rules?: { taxes?: unknown[]; service_charges?: unknown[] }; taxes?: unknown[]; service_charges?: unknown[] }>(`${P}/charge-codes/${c.id}`)
    const has = (cur.rules?.taxes ?? cur.taxes ?? []).length > 0
    if (!has) await api.put(`${P}/charge-codes/${c.id}/rules`, { taxes: [{ tax_id: tax.id, sequence: 2 }], service_charges: [{ service_charge_id: svc.id, sequence: 1 }] })
  }
}
