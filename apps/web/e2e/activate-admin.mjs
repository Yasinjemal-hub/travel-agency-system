/*
 * A freshly seeded administrator must replace the temporary password before anything else works. Does that once for the
 * walkthrough's disposable database: SEED_ADMIN_PASSWORD -> E2E_ADMIN_PASSWORD. Same port guard as walkthrough.mjs.
 */
const API = process.env.E2E_API ?? 'http://localhost:3100/api/v1';
const email = process.env.E2E_ADMIN_EMAIL ?? 'admin@travelagency.et';
const currentPassword = process.env.SEED_ADMIN_PASSWORD;
const newPassword = process.env.E2E_ADMIN_PASSWORD ?? 'Walk#Admin456';
if (new URL(API).port === '3000') {
  console.error('Refusing to run: E2E_API points at port 3000 (the development API and its real data).');
  process.exit(2);
}
const post = async (path, body, token) => {
  const r = await fetch(API + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${path} answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r.json().catch(() => null);
};
const { accessToken } = await post('/auth/login', { email, password: currentPassword });
await post('/auth/change-password', { currentPassword, newPassword }, accessToken);
console.log(`Administrator ${email} is ready`);
