/* Admin password-recovery browser tests. MOCKED backend only (page.route): no real email is ever sent. */
const { chromium } = require('playwright');
const SITE = process.env.SITE_ROOT || 'http://localhost:8765';
const BASE = 'https://mock-project.supabase.co';
let passed = 0, failed = 0;
const ok = (c, m) => { c ? passed++ : failed++; console.log((c ? 'PASS: ' : 'FAIL: ') + m); };
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const json = (r, b, s = 200) => r.fulfill({ status: s, contentType: 'application/json', headers: cors, body: JSON.stringify(b) });
const TOKEN = 'rec-tok-SECRET123';

async function open(browser, { hash = '', userStatus = 200, adminRows = [] } = {}) {
  const ctx = await browser.newContext(); const page = await ctx.newPage(); const log = { reqs: [], errors: [], console: [] };
  page.on('pageerror', e => log.errors.push(e.stack || String(e)));
  page.on('console', m => log.console.push(m.text()));
  await page.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: `window.DERYA_CONFIG={supabaseUrl:'${BASE}',supabaseAnonKey:'sb_publishable_${'x'.repeat(30)}'}` }));
  await page.route(BASE + '/**', r => {
    const q = r.request(), u = q.url(); log.reqs.push({ m: q.method(), u: u.replace(BASE, ''), auth: q.headers()['authorization'] || '', body: q.postData() || '' });
    if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    if (u.includes('/auth/v1/recover')) return json(r, {});
    if (u.includes('/auth/v1/logout')) return r.fulfill({ status: 204, headers: cors });
    if (u.includes('/auth/v1/user')) return userStatus === 200 ? json(r, { id: '1', email: 'o@example.test' }) : json(r, { msg: userStatus === 422 ? 'New password should be different from the old password.' : 'invalid JWT' }, userStatus);
    if (u.includes('/auth/v1/token')) return json(r, { access_token: 'tok-abc', user: { id: '11111111-1111-1111-1111-111111111111', email: 'o@example.test' } });
    if (u.includes('/rest/v1/admin_users')) return json(r, adminRows);
    return json(r, []);
  });
  await page.goto(SITE + '/admin/index.html' + hash, { waitUntil: 'load' }); await page.waitForTimeout(400);
  return { page, log, ctx };
}
const setPw = async (page, a, b = a) => { await page.fill('#recovery-form [name=password]', a); await page.fill('#recovery-form [name=confirm]', b); await page.click('#recovery-form button[type=submit]'); await page.waitForTimeout(600); };
const REC = '#access_token=' + TOKEN + '&refresh_token=r&expires_in=3600&token_type=bearer&type=recovery';

(async () => {
  const browser = await chromium.launch();
  { const { page, log, ctx } = await open(browser);
    ok(await page.isVisible('#forgot-link') && await page.isHidden('#recovery') && await page.isHidden('#forgot'), 'login shows a Forgot password link; recovery panel hidden by default');
    await page.click('#forgot-link'); ok(await page.isVisible('#forgot') && await page.isHidden('#login'), 'Forgot password opens the request form');
    await page.fill('#forgot-form [name=email]', 'o@example.test'); await page.click('#forgot-form button[type=submit]'); await page.waitForTimeout(500);
    const rq = log.reqs.find(r => r.m === 'POST' && r.u.startsWith('/auth/v1/recover'));
    ok(!!rq, 'request goes to Supabase /auth/v1/recover');
    ok(rq && new URL(BASE + rq.u).searchParams.get('redirect_to') === SITE + '/admin/', 'redirect_to is this origin + /admin/ (no localhost default)');
    ok(rq && JSON.parse(rq.body).email === 'o@example.test' && !/service_role/.test(rq.auth), 'only the email is sent, with the public key');
    ok(/If that email belongs/i.test(await page.textContent('#forgot-status')), 'neutral message (does not reveal whether the account exists)');
    ok(log.errors.length === 0, 'no uncaught errors'); await ctx.close(); }
  { const { page, log, ctx } = await open(browser, { hash: REC });
    ok(await page.isVisible('#recovery') && await page.isHidden('#login') && await page.isHidden('#app'), 'valid recovery link opens Set new password (dashboard stays hidden)');
    ok(!(await page.evaluate(() => location.href)).includes(TOKEN) && (await page.evaluate(() => location.hash)) === '', 'recovery token is removed from the URL immediately');
    await setPw(page, 'short1'); ok(!log.reqs.some(r => r.m === 'PUT'), 'too-short password is refused client-side (no request)');
    await setPw(page, 'a-long-passphrase-1', 'a-long-passphrase-2'); ok(!log.reqs.some(r => r.m === 'PUT'), 'mismatched confirmation is refused (no request)');
    await setPw(page, 'a-long-passphrase-1');
    const put = log.reqs.find(r => r.m === 'PUT' && r.u === '/auth/v1/user');
    ok(!!put && put.auth === 'Bearer ' + TOKEN && JSON.parse(put.body).password === 'a-long-passphrase-1', 'password updated through PUT /auth/v1/user with the recovery token');
    ok(log.reqs.some(r => r.u.includes('/auth/v1/logout')), 'recovery session is signed out after use');
    ok(await page.isVisible('#login') && await page.isHidden('#recovery') && /Password updated/.test(await page.textContent('#login-status')), 'returns to the sign-in form with a success message');
    ok(!log.reqs.some(r => /rest\/v1|rpc/.test(r.u)), 'recovery token never used against data/admin APIs');
    ok(!(await page.evaluate(() => JSON.stringify(Object.entries(sessionStorage).concat(Object.entries(localStorage))).includes('rec-tok'))), 'token not written to browser storage');
    ok(![...log.console, ...(await page.evaluate(() => document.body.innerText).then(t => [t]))].some(t => t.includes(TOKEN) || t.includes('a-long-passphrase')), 'token and password never appear in console or page text');
    ok(log.errors.length === 0, 'no uncaught errors ' + JSON.stringify(log.errors)); await ctx.close(); }
  { const { page, log, ctx } = await open(browser, { hash: REC, userStatus: 401 });
    await setPw(page, 'a-long-passphrase-1');
    ok(/invalid or has expired/i.test(await page.textContent('#recovery-status')), 'rejected/expired token shows a clear expired-link message');
    ok(await page.isVisible('#recovery') && await page.isHidden('#app'), 'failed update never reaches the dashboard');
    await setPw(page, 'a-long-passphrase-1'); ok(log.reqs.filter(r => r.m === 'PUT').length === 1, 'dead token is discarded; no retry with it');
    ok(!(await page.textContent('body')).includes(TOKEN), 'token not shown in the UI'); await ctx.close(); }
  { const { page, ctx } = await open(browser, { hash: REC, userStatus: 422 });
    await setPw(page, 'a-long-passphrase-1');
    ok(/different/i.test(await page.textContent('#recovery-status')) && await page.isVisible('#recovery'), 'policy rejection (e.g. same password) is explained; panel stays'); await ctx.close(); }
  { const { page, ctx } = await open(browser, { hash: '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired' });
    ok(await page.isVisible('#login') && await page.isHidden('#recovery') && /invalid or has expired/i.test(await page.textContent('#login-status')), 'expired link (otp_expired) shows an error on the sign-in form');
    ok((await page.evaluate(() => location.hash)) === '', 'error hash is cleared from the URL'); await ctx.close(); }
  { const { page, ctx } = await open(browser, { hash: '#access_token=abc&type=signup' });
    ok(await page.isVisible('#login') && await page.isHidden('#recovery'), 'a non-recovery token fragment does not open the password panel'); await ctx.close(); }
  { const { page, log, ctx } = await open(browser, { hash: REC, adminRows: [] });
    await setPw(page, 'a-long-passphrase-1');
    await page.fill('#login-form [name=email]', 'o@example.test'); await page.fill('#login-form [name=password]', 'a-long-passphrase-1'); await page.click('#login-form button[type=submit]'); await page.waitForTimeout(800);
    ok(await page.isHidden('#app') && /not an active portfolio owner|denied/i.test(await page.textContent('#login-status')), 'after a reset, a non-owner is still denied by the admin_users check');
    ok(!log.reqs.some(r => /rest\/v1\/(bookings|feedback)|rpc\/admin_/.test(r.u)), 'no private data requested for a non-owner'); await ctx.close(); }
  { const { page, log, ctx } = await open(browser, { hash: REC, adminRows: [{ user_id: '1', email: 'o@example.test', role: 'owner', active: true }] });
    await setPw(page, 'a-long-passphrase-1');
    await page.fill('#login-form [name=email]', 'o@example.test'); await page.fill('#login-form [name=password]', 'a-long-passphrase-1'); await page.click('#login-form button[type=submit]'); await page.waitForTimeout(900);
    ok(await page.isVisible('#app'), 'owner reaches the dashboard through the normal sign-in after reset'); await ctx.close(); }
  await browser.close(); console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
})();
