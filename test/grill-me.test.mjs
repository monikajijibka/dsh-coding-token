import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const skillPath = join(root, 'skills', 'grill-me', 'SKILL.md')

function parseFrontmatter(s) {
  assert.ok(s.startsWith('---\n'), 'frontmatter must open with ---')
  const end = s.indexOf('\n---', 4)
  assert.ok(end > 0, 'frontmatter must close with ---')
  const meta = {}
  for (const raw of s.slice(4, end).split('\n')) {
    if (!raw.trim()) continue
    const m = raw.match(/^([A-Za-z0-9_-]+): (.*)$/)
    assert.ok(m, 'frontmatter line must be key: value: ' + raw.slice(0, 60))
    assert.ok(!(m[1] in meta), 'duplicate frontmatter key: ' + m[1])
    meta[m[1]] = m[2]
  }
  return meta
}

test('v7.43 grill-me is a user-only skill with the original description', () => {
  assert.ok(existsSync(skillPath), 'skills/grill-me/SKILL.md must exist')
  assert.ok(readdirSync(join(root, 'skills')).includes('grill-me'), 'skills/grill-me dir must exist')
  const s = readFileSync(skillPath, 'utf8')
  const meta = parseFrontmatter(s)
  assert.equal(meta.name, 'grill-me')
  assert.equal(meta.description, 'A relentless interview to sharpen a plan or design.')
  assert.equal(meta['disable-model-invocation'], 'true', 'grill-me stays user-only (disable-model-invocation: true)')
  assert.ok(meta['user-invocable'] === undefined || meta['user-invocable'] === 'true', 'user invocation stays enabled by default')
})

test('v7.43 grill-me keeps design-tree rounds and asks with a Deep-PTC-style task card via ask_user_question', () => {
  const s = readFileSync(skillPath, 'utf8')
  for (const phrase of [
    'design tree', 'frontier', 'round', 'Finding facts is your job, never the user\'s',
    'ask_user_question', "not Deep PTC's `task` or `ui_card` tools",
    'Task card v<N> — awaiting your answers', 'Goals', 'Constraints', 'Acceptance', 'Context', 'Open questions',
    '- G1 [user]', '- C1 [user]', '- A1 [inferred]', '- K1', '- Q1',
    'once for the whole round', '"(Recommended)"', 'multi_select: true', 'Stop and wait',
    'Only after explicit confirmation', 'post the final task card', '还需要修改', '取消',
  ]) assert.ok(s.includes(phrase), 'grill-me SKILL.md missing: ' + phrase)
  assert.ok(!/^\s*disable-model-invocation:\s*false/m.test(s))
})
