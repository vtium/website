import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync, readdirSync, renameSync, existsSync, mkdtempSync, copyFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const read = path => readFileSync(path, 'utf8')
const json = path => JSON.parse(read(path))
const pins = json('pins.json')

function specs(tag) {
  assert.match(tag, /^v[0-9]+[.][0-9]+[.][0-9]+(?:-alpha[.][0-9]+)?$/)
  return [
    ['vtium-demo','vtium-demo-vm-x86_64-qemu.zip','QEMU / KVM'],
    ['vtium-demo','vtium-demo-vm-x86_64.ova','VirtualBox / VMware'],
    ['vtium-demo','SHA256SUMS-vm','VM checksums'],
    ['vtium','vtium-' + tag.slice(1) + '.tar.gz','Source archive'],
    ['vtium','vtium-' + tag.slice(1) + '-vendor.tar.zst','Rust dependencies'],
    ['vtium','SHA256SUMS','Source checksums']
  ]
}

export function normalize(release, repo, tag) {
  assert.equal(release.draft, false)
  assert.equal(release.tag_name, tag)
  if (repo === 'vtium') assert.equal(release.immutable, true)
  return specs(tag).filter(([owner]) => owner === repo).map(([,name]) => {
    const matches = release.assets.filter(a => a.name === name && a.state === 'uploaded')
    assert.equal(matches.length, 1, 'Missing or ambiguous asset ' + name)
    const a = matches[0]
    assert.match(a.digest, /^sha256:[0-9a-f]{64}$/)
    return {repo, name, url:a.browser_download_url, size:a.size, sha256:a.digest.slice(7)}
  })
}

export function validate(files, tag) {
  const expected = specs(tag)
  assert.equal(files.length, expected.length)
  return expected.map(([repo,name,label],i) => {
    const file = files[i]
    assert.equal(file.repo, repo)
    assert.equal(file.name, name)
    assert.equal(file.url, 'https://github.com/vtium/' + repo + '/releases/download/' + tag + '/' + name)
    assert.match(file.sha256, /^[0-9a-f]{64}$/)
    assert.ok(Number.isSafeInteger(file.size) && file.size > 0)
    return {...file, label}
  })
}

export function checkSums(group,sums) {
  for (const f of group) {
    const lines = sums.split('\n').filter(line=>line.endsWith('  '+f.name))
    assert.deepEqual(lines,[f.sha256+'  '+f.name])
  }
}

function releaseFiles() {
  const files = ['vtium-demo','vtium'].flatMap(repo => {
    const api = 'repos/vtium/' + repo + '/releases/tags/' + pins.release
    return normalize(JSON.parse(execFileSync('gh',['api',api])),repo,pins.release)
  })
  validate(files,pins.release)
  for (const manifest of files.filter(f=>f.name.startsWith('SHA256SUMS'))) {
    const data = execFileSync('curl',['-fsSL','--proto','=https','--retry','3','--max-time','60',manifest.url])
    assert.equal(createHash('sha256').update(data).digest('hex'),manifest.sha256)
    checkSums(files.filter(f=>f.repo===manifest.repo && f!==manifest),data.toString())
  }
  return files
}

function copyTree(src,dst) {
  mkdirSync(dst)
  for (const item of readdirSync(src,{withFileTypes:true})) {
    const input = join(src,item.name), output = join(dst,item.name)
    if (item.isDirectory()) { copyTree(input,output); continue }
    assert.ok(item.isFile() && (!item.name.startsWith('.') || item.name === '.lock'), input)
    if (item.name === '.lock') continue
    assert.ok(/^(?:LICENSE|COPYING)$|[.](?:html|js|css|json|svg|webm|woff2|png|gif|xml|conf|tape|txt|yaml|md)$/.test(item.name), input)
    if (/\.(?:html|xml|json)$/.test(item.name)) {
      let page = read(input)
      if (item.name.endsWith('.html')) {
        page = page.replaceAll('href="https://vtium.github.io/vtium/', 'href="https://vtium.org/')
          .replaceAll('content="https://vtium.github.io/vtium/', 'content="https://vtium.org/')
      } else {
        page = page.replaceAll('https://vtium.github.io/vtium/', 'https://vtium.org/')
      }
      writeFileSync(output,page)
    } else copyFileSync(input,output)
  }
}

function addOnce(path,anchor,links) {
  const page = read(path)
  assert.equal(page.split(anchor).length,2,'Expected one navigation anchor in ' + path)
  writeFileSync(path,page.replace(anchor,anchor + links))
}

function stage(consoleDir,libraryDir) {
  const inputs = {console:resolve(consoleDir),library:resolve(libraryDir)}
  for (const [id,dir] of Object.entries(inputs)) {
    assert.match(pins[id],/^[a-f0-9]{40}$/)
    const git = (...args) => execFileSync('git',['-C',dir,...args],{encoding:'utf8'}).trim()
    assert.equal(git('rev-parse','HEAD'),pins[id])
    assert.equal(git('status','--porcelain','--untracked-files=no'),'')
    for (const page of ['index.html','api/vtium_term/struct.Terminal.html']) {
      assert.ok(existsSync(join(dir,'target/site',page)), 'Build the site in ' + dir)
    }
  }
  const files = validate(json('releases.json'),pins.release)
  mkdirSync('target',{recursive:true})
  const tmp = mkdtempSync('target/staging-')
  for (const [id,dir] of Object.entries(inputs)) copyTree(join(dir,'target/site'),join(tmp,id))
  addOnce(tmp + '/console/index.html','Demo instructions</a>',
    ' <a class="md-button" href="https://packages.vtium.org/">Downloads</a> <a class="md-button" href="https://lib.vtium.org/">Rust library</a>')
  addOnce(tmp + '/library/index.html','<nav>','<a href="https://vtium.org/">Console</a>')
  const cards = files.map(f => '<a href="' + f.url + '"><strong>' + f.label + '</strong><span>' + f.name +
    '</span><small>' + (f.size > 1024 ? (f.size/1048576).toFixed(1)+' MiB' : f.size+' bytes') + ' ↗</small></a>')
  mkdirSync(tmp + '/packages')
  copyFileSync('packages/style.css',tmp + '/packages/style.css')
  copyFileSync('releases.json',tmp + '/packages/releases.json')
  writeFileSync(tmp + '/packages/index.html',read('packages/index.html')
    .replaceAll('@TAG@',pins.release).replace('@VM@',cards.slice(0,3).join('\n')).replace('@SRC@',cards.slice(3).join('\n')))
  const old = existsSync('target/public')
  if (old) renameSync('target/public',tmp + '-previous')
  try { renameSync(tmp,'target/public') }
  catch (error) {
    if (old) renameSync(tmp+'-previous','target/public')
    throw error
  }
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command,...args] = process.argv.slice(2)
  if (command === 'refresh') writeFileSync('releases.json',JSON.stringify(releaseFiles(),null,2)+'\n')
  else if (command === 'verify') assert.deepEqual(releaseFiles(),json('releases.json'))
  else if (command === 'stage' && args.length === 2) stage(...args)
  else throw Error('Use refresh, verify, or stage CONSOLE_CHECKOUT LIBRARY_CHECKOUT')
}
