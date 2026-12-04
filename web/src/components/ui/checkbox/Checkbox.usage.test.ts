import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { parse } from '@vue/compiler-sfc'
import { NodeTypes, type ElementNode, type TemplateChildNode } from '@vue/compiler-dom'
import { describe, expect, it } from 'vitest'

/**
 * A `Checkbox` with no text is a box with no name. The type of a component cannot see its slot, so this reads every template that uses one: a Checkbox with nothing inside it
 * needs an `aria-label` or `aria-labelledby` (static or bound).
 */
const root = join(__dirname, '..', '..', '..') // web/src

function vueFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : vueFiles(path)
    return name.endsWith('.vue') ? [path] : []
  })
}

const named = (el: ElementNode): boolean =>
  el.props.some((p) => (p.type === NodeTypes.ATTRIBUTE && (p.name === 'aria-label' || p.name === 'aria-labelledby')) || (p.type === NodeTypes.DIRECTIVE && p.name === 'bind' && p.arg?.type === NodeTypes.SIMPLE_EXPRESSION && (p.arg.content === 'aria-label' || p.arg.content === 'aria-labelledby')))

const hasText = (el: ElementNode): boolean => el.children.some((c) => !(c.type === NodeTypes.COMMENT || (c.type === NodeTypes.TEXT && c.content.trim() === '')))

function checkboxes(nodes: TemplateChildNode[], out: ElementNode[]): void {
  for (const n of nodes) {
    if (n.type === NodeTypes.IF) for (const b of n.branches) checkboxes(b.children, out)
    else if (n.type === NodeTypes.FOR) checkboxes(n.children, out)
    else if (n.type === NodeTypes.ELEMENT) {
      if (n.tag === 'Checkbox') out.push(n)
      checkboxes(n.children, out)
    }
  }
}

/** The places in a template where a Checkbox with no text has no name ("file:line"). */
function unnamedBoxes(source: string, file = 'x.vue'): string[] {
  const ast = parse(source, { filename: file, sourceMap: false }).descriptor.template?.ast // only the template AST is read
  if (!ast) return []
  const found: ElementNode[] = []
  checkboxes(ast.children, found)
  return found.filter((el) => !hasText(el) && !named(el)).map((el) => `${file}:${el.loc.start.line}`)
}

describe('Checkbox usage', () => {
  it('sees a box with no text and no name, and not one that has either', () => {
    expect(unnamedBoxes('<template><Checkbox v-model="a" /></template>')).toEqual(['x.vue:1'])
    expect(unnamedBoxes('<template><div>\n<Checkbox v-model="a"></Checkbox></div></template>')).toEqual(['x.vue:2'])
    expect(unnamedBoxes('<template><Checkbox v-model="a" aria-label="Pick" /></template>')).toEqual([])
    expect(unnamedBoxes('<template><Checkbox v-model="a" :aria-label="t(\'x\')" /></template>')).toEqual([])
    expect(unnamedBoxes('<template><Checkbox v-model="a" aria-labelledby="h" /></template>')).toEqual([])
    expect(unnamedBoxes('<template><Checkbox v-model="a">Agree</Checkbox></template>')).toEqual([])
    expect(unnamedBoxes('<template><tr v-for="r in rows"><td><Checkbox v-if="x" v-model="a" /></td></tr></template>')).toEqual(['x.vue:1'])
  })
})

// One test per file (as PageHeader.slots): a single test that parsed every template went past the time limit of a test when the whole suite ran
// beside it (docs/user-guide/_laporan.md section 9); a file takes a few milliseconds, and only a file that uses a Checkbox is parsed.
const files = vueFiles(root).map((f) => [relative(root, f).replaceAll('\\', '/'), f] as const)

describe('Checkbox usage in the pages', () => {
  it('reads every template', () => {
    expect(files.length).toBeGreaterThan(100)
  })

  it.each(files)('has a name for every Checkbox of %s that has no text', (name, file) => {
    const text = readFileSync(file, 'utf8')
    const bad = text.includes('<Checkbox') ? unnamedBoxes(text, name) : []
    expect(bad, 'A Checkbox with no text needs an aria-label (a box has no name of its own).').toEqual([])
  })
})
