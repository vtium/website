// Exercise the production host names against a loopback container without DNS.
const {chromium} = require('playwright')
const assert = require('node:assert/strict')
const {mkdirSync} = require('node:fs')
const {request} = require('node:http')
const https = require('node:https')
const {readFileSync} = require('node:fs')
const {createHash, X509Certificate} = require('node:crypto')

const port = Number(process.argv[2])
assert.ok(Number.isSafeInteger(port) && port > 0 && port < 65536)
const demo = process.env.CHECK_DEMO === '1'
const local = ['vtium.org','www.vtium.org','vtium.io','www.vtium.io','vtium.com','www.vtium.com','lib.vtium.org','packages.vtium.org']
const failures = []
async function run() {
  const cert = readFileSync(process.env.TEST_CERT)
  const pin = createHash('sha256').update(new X509Certificate(cert).publicKey.export({type:'spki',format:'der'})).digest('base64')
  const server = https.createServer({cert,key:readFileSync(process.env.TEST_KEY)},(req,res) => {
    if (!local.includes(req.headers.host)) return res.writeHead(400).end()
    const proxy = request({hostname:'127.0.0.1',port,path:req.url,headers:{Host:req.headers.host}},response=>{
      if (response.statusCode >= 400 && req.url !== '/favicon.ico') failures.push(req.url)
      res.writeHead(response.statusCode,response.headers)
      response.pipe(res)
    })
    proxy.on('error',err=>{failures.push(err.message); res.writeHead(502).end()})
    proxy.end()
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  server.unref()
  const rules = local.map(name=>'MAP '+name+':443 127.0.0.1:'+server.address().port)
  if (demo) rules.push('EXCLUDE vtium.github.io')
  rules.push('MAP * ~NOTFOUND')
  const browser = await chromium.launch({headless:process.env.INTERACTIVE !== '1',executablePath:process.env.CHROMIUM || undefined,args:[
    '--no-proxy-server','--host-resolver-rules='+rules.join(', '),'--ignore-certificate-errors-spki-list='+pin
  ]})
  try {
    mkdirSync('target/screens',{recursive:true})
    const context = await browser.newContext({serviceWorkers:'block',viewport:{width:1360,height:960}})
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    page.on('pageerror',e=>failures.push(e.message))
    page.on('requestfailed',req=>{if (req.url().startsWith('https://vtium.github.io/')) console.error('Demo request failed',req.failure()?.errorText)})
    await page.goto('https://www.vtium.io/?via=test')
    assert.equal(page.url(),'https://vtium.org/?via=test')
    await page.locator('h1').first().waitFor()
    await page.screenshot({path:'target/screens/console.png'})
    const about = page.locator('article')
    assert.equal(await about.locator('img[src*="showcase/"]').count(),0)
    const welcome = about.locator('img[src$="figures/welcome.png"]')
    assert.equal(await welcome.count(),1)
    assert.ok(await welcome.evaluate(img => img.naturalWidth > 0 && img.alt.includes('prompt')))
    assert.equal(await page.locator('iframe').count(),0)
    for (const dest of ['try-in-browser/','install/','https://github.com/vtium/vtium',
      'https://packages.vtium.org/#packages','https://packages.vtium.org/#signing-keys',
      'https://packages.vtium.org/','https://lib.vtium.org/','https://aur.archlinux.org/packages/vtium']) {
      assert.equal(await about.locator('a[href="'+dest+'"]').count(),1,dest)
    }
    assert.equal(await page.locator('.md-sidebar:visible .md-nav__link:visible').count(),0)
    // A nested index can silently replace the tab's intended landing page.
    const tabs = page.locator('.md-tabs__link')
    assert.deepEqual(await tabs.evaluateAll(links => links.map(a => [a.textContent.trim(), a.pathname])), [
      ['About VTium','/'], ['Install','/install/'], ['Configuration','/configure/'],
      ['Linux','/concepts/start-up/'], ['Features','/features/'], ['Terminal API','/home/language/'],
      ['Help','/troubleshooting/'], ['For contributors','/architecture/']
    ])
    await tabs.filter({hasText:'Features'}).click()
    for (const dest of ['showcase/','why-vtium/','vtium-in-depth/','concepts/suite/']) {
      assert.ok(await page.locator('.md-sidebar--primary a[href$="'+dest+'"]').first().isVisible(),dest)
    }
    await tabs.filter({hasText:'Terminal API'}).click()
    const families = page.locator('article a[href*="sequences/#"]')
    assert.deepEqual(await families.evaluateAll(links => links.map(a => a.hash)), [
      '#control-characters', '#esc-sequences', '#csi-sequences', '#osc-strings', '#dcs-strings', '#apc-strings'
    ])
    await families.filter({hasText:'CSI sequences'}).click()
    await page.locator('h2#csi-sequences').waitFor()
    await page.setViewportSize({width:390,height:844})
    await page.goto('https://vtium.org/')
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({path:'target/screens/about-mobile.png',fullPage:true})
    await page.locator('label[for="__drawer"].md-header__button').click()
    await page.locator('nav.md-nav--primary > .md-nav__list > li > label').filter({hasText:'Help'}).first().click()
    await page.locator('a.md-nav__link[href$="get-a-usable-console-back/"]').first().click()
    assert.equal(page.url(),'https://vtium.org/get-a-usable-console-back/')
    await page.setViewportSize({width:1360,height:960})
    await page.goto('https://vtium.org/')
    await page.locator('.md-search__button').click()
    const search = page.locator('input[placeholder="Search"]:visible').first()
    await search.fill('Cullet')
    await page.locator('a:visible').filter({hasText:/Cullet/}).first().waitFor()
    await page.keyboard.press('Escape')
    await about.locator('a[href="https://packages.vtium.org/"]').click()
    assert.equal(page.url(),'https://packages.vtium.org/')
    assert.equal(await page.locator('section:not([aria-label="Linux packages"]) a[href^="https://github.com/vtium/"]').count(),6)
    assert.deepEqual(await page.locator('section a strong').allTextContents(),[
      'QEMU / KVM','VirtualBox / VMware','VM checksums',
      'Source archive','Rust dependencies','Source checksums'
    ])
    assert.equal(await page.getByRole('region',{name:'Linux packages'}).getByRole('link').count(),6)
    await page.screenshot({path:'target/screens/downloads.png',fullPage:true})
    await page.setViewportSize({width:390,height:844})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({path:'target/screens/mobile.png',fullPage:true})
    await page.setViewportSize({width:1360,height:960})
    await page.getByRole('link',{name:'Rust library'}).click()
    await page.screenshot({path:'target/screens/library.png'})
    await page.locator('a[href="api/vtium_term/struct.Terminal.html"]').first().click()
    await page.getByRole('heading',{name:/Terminal/}).first().waitFor()
    await page.locator('a.src').first().click()
    assert.ok(page.url().includes('/api/src/'))
    await page.goto('https://vtium.org/try-in-browser/')
    assert.equal(await page.locator('iframe').count(),0)
    if (demo) {
      await page.locator('#vtium-demo-load').click()
      const frame = page.frameLocator('#vtium-demo-frame iframe')
      const start = frame.getByRole('button',{name:/Start the demo/i}).first()
      await start.waitFor({timeout:45000})
      await start.click({trial:true,timeout:30000})
      await page.screenshot({path:'target/screens/demo.png'})
    }
    assert.deepEqual(failures,[])
    console.log('Browser checks passed. Live GitHub Pages iframe checked:',demo)
    if (process.env.INTERACTIVE === '1') {
      await page.goto('https://vtium.org/')
      console.log('Close the preview window to stop nginx.')
      await new Promise(resolve=>page.once('close',resolve))
    }
  } finally { await browser.close();server.close() }
}
run().catch(error=>{console.error(error);process.exitCode=1})
