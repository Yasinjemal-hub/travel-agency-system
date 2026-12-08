/*
 * Checks the screens added for the SRS compliance work (reports, messages, files, flight changes, escalation, price options,
 * Telegram link, merge, settings) in Chrome. Same rules and variables as walkthrough.mjs: ONLY against an isolated stack.
 *   node e2e/srs-screens.mjs      (E2E_WEB, E2E_API, E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD, E2E_SHOTS; TELEGRAM_BOT_USERNAME=TestBot on the API)
 */
import os from 'node:os';
import { chromium } from 'playwright-core';
const WEB = process.env.E2E_WEB ?? 'http://localhost:5174', API = process.env.E2E_API ?? 'http://localhost:3100/api/v1';
const EMAIL = process.env.E2E_ADMIN_EMAIL, PASSWORD = process.env.E2E_ADMIN_PASSWORD, OUT = (process.env.E2E_SHOTS ?? os.tmpdir()) + '/';
if (new URL(API).port === '3000' || !EMAIL || !PASSWORD) {
  console.error('Refusing to run: needs an isolated API (not port 3000) and E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD of its database.');
  process.exit(2);
}
const T='n'+Date.now().toString(36); const log=[]; let bad=0;
const ok=async(n,f)=>{ try{ const r=await f(); if(r===false) throw new Error('false'); console.log('PASS',n);}catch(e){bad++;console.log('FAIL',n,String(e.message).slice(0,260));await page.screenshot({path:OUT+'fail'+bad+'.png'}).catch(()=>{});} };
const api=async(m,p,t,b)=>{const r=await fetch(API+p,{method:m,headers:{'content-type':'application/json',...(t?{authorization:'Bearer '+t}:{})},body:b?JSON.stringify(b):undefined});const x=await r.text();return {status:r.status,body:x?JSON.parse(x):null};};
const tok=(await api('POST','/auth/login',null,{email:EMAIL,password:PASSWORD})).body.accessToken;
const ag=(await api('GET','/users?pageSize=100',tok)).body; const agent=ag.data.find(u=>u.role==='SALES_AGENT'&&u.isActive).id;
const ph=()=>'+2519'+String(Math.floor(Math.random()*1e8)).padStart(8,'0');
const cust=(await api('POST','/customers',tok,{fullName:T+' Keep',phone:ph()})).body, dup=(await api('POST','/customers',tok,{fullName:T+' Dup',phone:ph()})).body;
const day=n=>new Date(Date.now()+n*864e5).toISOString().slice(0,10);
const sale=(await api('POST','/sales',tok,{customerId:cust.id,salesAgentId:agent,currency:'ETB',subtotal:1000,segments:[{airline:'Ethiopian Airlines',flightNo:'ET 600',origin:'ADD',destination:'DXB',departAt:day(20)+'T08:00:00.000Z',arriveAt:day(20)+'T12:00:00.000Z',travelClass:'Economy'}]}));
if(sale.status!==201) console.log('sale',JSON.stringify(sale).slice(0,400));
const kase=(await api('POST','/support-cases',tok,{customerId:cust.id,subject:T+' case',description:'x'})).body;
const inq=(await api('POST','/inquiries',tok,{customerId:cust.id,tripType:'ONE_WAY',origin:'ADD',destination:'DXB',travelDate:day(30),adults:1,channel:'phone'})).body;
const me=(await api('GET','/auth/me',tok)).body; const meId=me?.id??me?.user?.id;
await api('PATCH',`/inquiries/${inq.id}/assign`,tok,{assignedTo:agent}).then(r=>r.status>299&&console.log('assign',JSON.stringify(r))); await api('PATCH',`/inquiries/${inq.id}/status`,tok,{status:'IN_PROGRESS'});
for(const a of ['Alpha Air','Beta Air']) {const r=await api('POST',`/inquiries/${inq.id}/options`,tok,{airline:a,flightNumbers:'ET 600',departAt:day(30)+'T08:00:00.000Z',arriveAt:day(30)+'T12:00:00.000Z',stops:0,travelClass:'Economy',fareAdult:100,currency:'ETB'}); if(r.status!==201) console.log('opt',JSON.stringify(r).slice(0,300));}
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const ctx=await browser.newContext({viewport:{width:1366,height:900}}); const page=await ctx.newPage(); page.setDefaultTimeout(15000);
page.on('pageerror',e=>log.push('pageerror '+e.message)); page.on('response',r=>{if(r.url().includes('/api/v1/')&&r.status()>=400&&!r.url().includes('refresh'))log.push(r.status()+' '+r.request().method()+' '+r.url().replace(/.*v1/,''))});
await page.goto(WEB+'/login?tab=staff'); await page.getByLabel(/email/i).fill(EMAIL); await page.getByLabel(/^password$/i).fill(PASSWORD); await page.getByRole('button',{name:/sign in/i}).click(); await page.waitForURL(u=>!u.pathname.startsWith('/login'));
const go=async p=>{await page.evaluate(to=>{history.pushState({},'',to);dispatchEvent(new PopStateEvent('popstate'))},p);await page.waitForTimeout(700);};
const see=t=>page.getByText(t).locator('visible=true').first().waitFor(); const dlg=()=>page.getByRole('dialog'); const pdf={name:'ticket.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF\n')};
await ok('dashboard',async()=>{await page.goto(WEB+'/analytics');await page.waitForTimeout(6000);await page.screenshot({path:OUT+'dash.png',fullPage:true});await see(/Open (support )?cases/i)});
for(const k of ['inquiry-summary','sales-by-airline','sales-by-destination','upcoming-departures','pending-payments','cancelled-refunded','support-performance']) await ok('report '+k,async()=>{await go('/reports/'+k);await page.locator('main table, main [role=status], main h3, main :text("Nothing in this period")').first().waitFor()});
await ok('report export',async()=>{await go('/reports/sales-by-airline');await page.locator('main table').waitFor();const b=page.getByRole('button',{name:/excel/i}).first();if(!(await b.isVisible().catch(()=>false)))await page.getByRole('button',{name:/export/i}).first().click();const [d]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:/excel/i}).or(page.getByRole('menuitem',{name:/excel/i})).first().click()]);await page.screenshot({path:OUT+'report.png'});return /xlsx$/.test(d.suggestedFilename())});
await ok('messages',async()=>{await go('/messages');await page.locator('main table').waitFor();await page.screenshot({path:OUT+'messages.png'})});
await ok('broadcast preview',async()=>{await page.getByRole('button',{name:/broadcast/i}).first().click();await dlg().waitFor();await page.screenshot({path:OUT+'broadcast.png'});await page.keyboard.press('Escape')});
await ok('sale files',async()=>{await go('/sales/'+sale.body.id+'?tab=files');await page.locator('main input[type=file]').first().setInputFiles(pdf);await see('ticket.pdf')});
await ok('sale change flights',async()=>{await go('/sales/'+sale.body.id+'?tab=flights');await page.getByRole('button',{name:'Change flights'}).click();await dlg().getByLabel('Flight no.').fill('ET 602');await dlg().getByLabel('Why do the flights change?').fill('moved');await dlg().getByRole('button',{name:'Change flights'}).click();await see('ET 602')});
await ok('case files',async()=>{await go('/support/'+kase.id+'?tab=files');await page.locator('main input[type=file]').first().setInputFiles(pdf);await see('ticket.pdf')});
await ok('escalate',async()=>{await page.getByRole('button',{name:'Escalate'}).click();await dlg().getByLabel('Escalate to').click();await page.getByRole('option').first().click();await dlg().getByLabel('Reason').fill('urgent matter');await dlg().getByRole('button',{name:'Escalate'}).click();await see('urgent matter');await page.screenshot({path:OUT+'case.png'})});
await ok('edit option',async()=>{await go('/inquiries/'+inq.id+'?tab=options');await page.getByRole('button',{name:'Edit',exact:true}).locator('visible=true').last().click();await dlg().getByRole('heading',{name:'Edit price option'}).waitFor();await dlg().getByLabel('Airline').fill('Gamma Air');await dlg().getByRole('button',{name:'Save'}).click();await see(/Gamma Air/)});
await ok('choose options + copy',async()=>{await dlg().waitFor({state:'detached'});await page.getByRole('button',{name:'Send options to customer'}).click();await dlg().locator('pre').waitFor();await dlg().getByRole('checkbox').first().click();await page.waitForTimeout(1200);const t=await dlg().locator('pre').textContent();await page.screenshot({path:OUT+'send.png'});await page.keyboard.press('Escape');return /Air/.test(t)&&!(/Alpha Air/.test(t)&&/Gamma Air/.test(t))});
await ok('remove option',async()=>{await page.getByRole('button',{name:/^Remove the Alpha|^Remove the Gamma|^Remove the Beta/}).first().click();await page.getByRole('alertdialog').getByRole('button',{name:'Remove'}).click();await see('Price option removed')});
await ok('telegram link + QR',async()=>{await go('/customers/'+cust.id);await page.getByRole('tab',{name:/Telegram/}).click();await page.getByRole('button',{name:'Create Telegram link'}).click();await see(/t\.me\/TestBot\?start=/);await page.locator('svg[role=img], svg:has(title)').first().waitFor();await page.screenshot({path:OUT+'tg.png'});await page.getByRole('button',{name:'Cancel link'}).click();await page.getByRole('alertdialog').getByRole('button',{name:'Cancel link'}).click();await see('Link cancelled')});
await ok('merge',async()=>{await go('/customers/'+dup.id);await page.getByRole('button',{name:'More actions'}).click();await page.getByRole('menuitem',{name:/Merge/}).click();await dlg().getByRole('combobox').click();await page.getByPlaceholder('Type to search…').fill(T);await page.locator('[cmdk-item]').filter({hasText:T+' Keep'}).first().click();await dlg().getByRole('button',{name:'Merge'}).click();await page.waitForURL(u=>u.pathname.endsWith(cust.id))});
await ok('settings: categories and switches',async()=>{await go('/admin/settings');await page.getByLabel('New category').fill('Cat '+T);await page.getByRole('button',{name:'Add',exact:true}).click();await see('Cat '+T);await see('Payment reminders');await see(/register themselves/);await page.screenshot({path:OUT+'settings.png',fullPage:true})});
await ok('templates',async()=>{await go('/admin/templates');await page.locator('main h1').waitFor()});
console.log(log.join('\n')||'no page or API errors'); await browser.close(); process.exitCode = bad ? 1 : 0;
