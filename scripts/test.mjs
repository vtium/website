import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { validate, normalize, checkSums } from './stage.mjs'

const release = JSON.parse(readFileSync('releases.json'))
const tag = JSON.parse(readFileSync('pins.json')).release
const file = release[0]
assert.equal(validate(release, tag).length, 6)
for (const patch of [
  { url: file.url.replace('github.com', 'github.com.example') },
  { url: file.url + '?temporary' }, { url: file.url.replace(tag, 'latest') },
  { sha256: 'wrong' }, { size: 0 }, { name: '../secret' }, { repo: 'external' }
]) {
  assert.throws(() => validate([{ ...file, ...patch }, ...release.slice(1)], tag))
}
assert.throws(() => validate(release.slice(1), tag))
assert.throws(() => validate([...release, file], tag))
assert.throws(() => normalize({draft:true}, 'vtium', tag))
console.log('Rejected invalid origins, paths, versions, digests, sizes, missing assets and duplicates')
const group = release.slice(0,2)
const sums = group.map(f=>f.sha256+'  '+f.name).join('\n')+'\n'
checkSums(group,sums)
assert.throws(()=>checkSums(group,sums+sums))
assert.throws(()=>checkSums(group,sums.replace(group[0].sha256,'0'.repeat(64))))
assert.throws(()=>checkSums(group,''))
assert.throws(()=>normalize({draft:false,tag_name:tag,immutable:false,assets:[]},'vtium',tag))
