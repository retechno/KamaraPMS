import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { en } from '@/i18n/locales/en'
import { id } from '@/i18n/locales/id'

// The permissions and their groups, as the server declares them (internal/platform/auth/permissions.go).
const source = readFileSync(resolve(__dirname, '../../../internal/platform/auth/permissions.go'), 'utf8')
const inventory = [...source.matchAll(/"(inventory\.[a-z_]+)"/g)].map((m) => m[1]!)
const all = [...source.matchAll(/Permission = "([a-z_]+\.[a-z_]+)"/g)].map((m) => m[1]!)
const groups = [...new Set([...source.matchAll(/^\s*\{Perm[A-Za-z]+, "([^"]+)"/gm)].map((m) => m[1]!))]

describe('the words of the permissions', () => {
  // Item 8 of PR C2: 11 of the 14 inventory permissions had no label, so the role screen showed the English description of the server to an Indonesian administrator.
  it('names every inventory permission in English and in Indonesian', () => {
    expect(inventory.length).toBe(14)
    for (const code of inventory) {
      const key = code.replace(/\./g, '_')
      expect((en.permissionLabel as Record<string, string>)[key], `en ${code}`).toBeTruthy()
      expect((id.permissionLabel as Record<string, string>)[key], `id ${code}`).toBeTruthy()
    }
  })

  // _laporan §3: the approval rules named the approver of a banquet discount and of an asset disposal by the raw code (banquet.confirm, asset.dispose).
  it('names every permission and every group of the server in English and in Indonesian', () => {
    expect(all.length).toBeGreaterThan(100)
    expect(all).toContain('banquet.confirm')
    expect(all).toContain('asset.dispose')
    for (const code of all) {
      const key = code.replace(/\./g, '_')
      expect((en.permissionLabel as Record<string, string>)[key], `en ${code}`).toBeTruthy()
      expect((id.permissionLabel as Record<string, string>)[key], `id ${code}`).toBeTruthy()
    }
    expect(groups).toEqual(expect.arrayContaining(['Inventory', 'Banquet', 'Fixed assets']))
    for (const group of groups) {
      const key = group.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
      expect((en.permissionGroup as Record<string, string>)[key], `en ${group}`).toBeTruthy()
      expect((id.permissionGroup as Record<string, string>)[key], `id ${group}`).toBeTruthy()
    }
  })
})
