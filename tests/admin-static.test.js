const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const html = fs.readFileSync('admin/index.html','utf8');
const js = fs.readFileSync('admin/admin.js','utf8');
test('admin route is excluded from search indexing',()=>assert.match(html,/<meta name="robots" content="noindex,nofollow">/));
test('admin authenticates through Supabase Auth and checks owner authorization',()=>{
  assert.match(js,/auth\/v1\/token\?grant_type=password/);
  assert.match(js,/admin_users/);
  assert.match(js,/admin\.role!=='owner'/);
});
test('dashboard uses owner-only RPCs for overview, publishing and analytics',()=>{
  for(const name of ['admin_overview','admin_publish_content','admin_analytics_summary','admin_retry_notification']) assert.ok(js.includes(name),name);
});
test('dashboard includes private booking and feedback workflows',()=>{
  for(const name of ['bookings','booking_notes','feedback','notification_deliveries']) assert.ok(js.includes(name),name);
});
test('browser code contains no privileged provider or Supabase secrets',()=>{
  for(const secret of ['SUPABASE_SERVICE_ROLE_KEY','TELEGRAM_BOT_TOKEN','WHATSAPP_ACCESS_TOKEN']) assert.ok(!js.includes(secret),secret);
  assert.ok(!html.includes('service_role'));
});
test('dashboard does not persist access tokens in browser storage',()=>{
  assert.ok(!/localStorage|sessionStorage/.test(js));
});

test('booking separates client contact preference from owner notification channel',()=>{
  const page = fs.readFileSync('index.html','utf8');
  const publicJs = fs.readFileSync('cms-public.js','utf8');
  const handler = fs.readFileSync('supabase/functions/_shared/handlers.ts','utf8');
  assert.match(page,/<select name="contact_method" required>/);
  assert.match(page,/<select name="delivery_channel" required>/);
  assert.match(page,/name="telegram_username"/);
  assert.match(page,/name="country_code"/);
  assert.match(publicJs,/\['email','telegram','whatsapp'\]/);
  assert.match(handler,/contact_method: contactMethod/);
  assert.match(handler,/telegram_username: telegramUsername/);
});

test('booking and admin forms contain real line breaks, not visible escaped sequences',()=>{
  const page = fs.readFileSync('index.html','utf8');
  assert.ok(!page.includes('\\n'));
  assert.ok(!html.includes('\\n'));
});
test('project upload errors are caught and save button is restored',()=>{
  assert.match(js,/try\{const f=new FormData\(form\)/);
  assert.match(js,/finally\{btn\.disabled=false\}/);
});

test('CMS draft saving iterates over every text field and image input',()=>{
  assert.match(js,/for\s*\(const el of \$\$\('\[data-content-key\]'\)\)/);
  assert.match(js,/for\s*\(const el of \$\$\('\[data-content-image\]'\)\)/);
  assert.doesNotMatch(js,/for\s*\(const el of \$\('\[data-content-(?:key|image)\]'\)\)/);
});

test('admin page ships a strict CSP and no inline script or style (so the CSP cannot be bypassed)', () => {
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /script-src 'self'/);
  assert.doesNotMatch(html, /unsafe-inline|unsafe-eval/);
  assert.doesNotMatch(html, /\son\w+=|<script>|\sstyle=/i);
});

test('password recovery uses Supabase Auth only, in memory, with no localhost or secrets',()=>{
  assert.match(js,/auth\/v1\/recover\?redirect_to=/);
  assert.match(js,/auth\/v1\/user/);
  assert.ok(!/localhost|127\.0\.0\.1/.test(js+html));
  assert.match(js,/history\.replaceState/);
  assert.ok(!/signup/i.test(js.replace(/signup['"]?\)?/,'')) || !/auth\/v1\/signup/.test(js));
});
