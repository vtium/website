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

// Check each distribution against the fingerprint in its signed recipe commit.
const page = readFileSync('packages/index.html', 'utf8')
const keys = [...page.matchAll(/<dt>([^<]+)<\/dt>\s*<dd><code>([^<]+)<\/code><\/dd>/g)]
assert.deepEqual(keys.map(([,family,key]) => [family,key]), [
  ['Arch Linux', '83D79080661E7F5635B09B93C01E523F29C7FE8E'],
  ['Debian and Ubuntu', '4111C82BF418862DA67D0FDCF2011DB95923FD48'],
  ['Fedora and openSUSE', 'B379F20FDAE63904BBCA98459488D5B384A02A08']
])

const native = page.match(/<section aria-label="Linux packages">([\s\S]*?)<\/section>/)
assert.ok(native, 'Missing Linux package links')
assert.deepEqual([...native[1].matchAll(/<a href="([^"]+)">([^<]+)/g)].map(([,url,label]) => [label,url]), [
  ['Arch Linux', 'https://github.com/vtium/vtium-arch/releases/tag/arch-x86_64-v0.1.0-alpha.18-2'],
  ['Debian 13', 'https://github.com/vtium/vtium-debian/releases/tag/debian-trixie-amd64-v0.1.0-alpha.18-1'],
  ['Ubuntu 24.04 LTS', 'https://github.com/vtium/vtium-debian/releases/tag/ubuntu-noble-amd64-v0.1.0-alpha.18-1'],
  ['Ubuntu 26.04 LTS', 'https://github.com/vtium/vtium-debian/releases/tag/ubuntu-resolute-amd64-v0.1.0-alpha.18-1'],
  ['Fedora 44', 'https://github.com/vtium/vtium-rpm/releases/tag/fedora-44-x86_64-v0.1.0-alpha.18-1'],
  ['openSUSE Tumbleweed', 'https://github.com/vtium/vtium-rpm/releases/tag/tumbleweed-x86_64-v0.1.0-alpha.18-1']
])
