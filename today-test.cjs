const {webkit}=require(process.env.PLAYWRIGHT_PATH||'playwright')
const assert=require('node:assert/strict')
;(async()=>{
 const b=await webkit.launch()
 try{
 for(const phone of [true,false]){
 const p=await b.newPage({isMobile:phone,hasTouch:phone,locale:'en-AU',timezoneId:'Australia/Sydney'})
 await p.goto('file://'+__dirname+'/App/index.html')
 await p.evaluate(()=>newNote())
 const today=await p.evaluate(()=>new Date().toLocaleDateString(undefined,{day:'numeric',month:'long',year:'numeric'}))
 await p.keyboard.type('Plans @today!')
 assert.equal(await p.locator('#title').textContent(),'Plans '+today+'!')
 await p.keyboard.press('Enter')
 await p.keyboard.type('On @Today and me@today.com')
 assert.equal(await p.locator('#doc').textContent(),'On '+today+' and me@today.com')
 await p.keyboard.press('Enter')
 await p.evaluate(()=>styleLine('check'))
 await p.keyboard.type('@today')
 assert.equal(await p.locator('#doc .check').textContent(),today)
 await p.evaluate(()=>historyMove(undo,redo))
 assert.equal(await p.locator('#doc .check').textContent(),'@today')
 await p.evaluate(()=>{historyMove(redo,undo);flush();edit(current)})
 assert.equal(await p.locator('#doc .check').textContent(),today)
 console.log('PASS',phone?'phone':'desktop',today)
 }
 }finally{await b.close()}
})()
