import { CustomerAuthService } from './customer-auth.service';
import { CustomerJwtStrategy } from './customer-jwt.strategy';
import { customerPortalEnabled, portalPageUrl } from './portal-config';
import { TelegramRegistrationService } from './telegram-registration.service';

/** SRS section 2: "Customers never log in; they only talk to the bot." The portal is closed unless it is switched on explicitly. */
describe('customer portal closed (SRS section 2)', () => {
  const before = process.env.CUSTOMER_PORTAL_ENABLED;
  beforeEach(() => delete process.env.CUSTOMER_PORTAL_ENABLED);
  afterAll(() => {
    if (before === undefined) delete process.env.CUSTOMER_PORTAL_ENABLED;
    else process.env.CUSTOMER_PORTAL_ENABLED = before;
  });

  /** Any database access is a failure: a closed portal must not look at accounts, sessions or tokens. */
  const untouchable = new Proxy({}, { get: (_t, k) => { throw new Error(`database touched: ${String(k)}`); } }) as any;
  const closed = { response: { code: 'PORTAL_DISABLED' }, status: 403 };

  it.each([[undefined, false], ['', false], ['false', false], ['1', false], ['true', true], [' TRUE ', true]])('CUSTOMER_PORTAL_ENABLED=%s -> %s', (v, expected) => {
    expect(customerPortalEnabled({ CUSTOMER_PORTAL_ENABLED: v } as NodeJS.ProcessEnv)).toBe(expected);
  });

  it('refuses sign-in', () => expect(new CustomerAuthService(untouchable).login('a@b.test', 'Passw0rd!')).rejects.toMatchObject(closed));

  it('refuses to extend an existing session', () => expect(new CustomerAuthService(untouchable).refresh('token')).rejects.toMatchObject(closed));

  it('refuses an access token issued before the portal was closed', () =>
    expect(new CustomerJwtStrategy(untouchable).validate({ sub: 'c1', typ: 'customer' })).rejects.toMatchObject(closed));

  it('refuses registration links, which would create a login', async () => {
    const service = new TelegramRegistrationService(untouchable, {} as any);
    await expect(service.peek('a'.repeat(43))).rejects.toMatchObject(closed);
    await expect(service.register('a'.repeat(43), { password: 'x', passwordConfirm: 'x' } as any)).rejects.toMatchObject(closed);
  });

  it('gives messages no portal link while closed, and the real one while open', () => {
    expect(portalPageUrl('login')).toBeUndefined();
    expect(portalPageUrl('trips', { CUSTOMER_PORTAL_ENABLED: 'true', FRONTEND_URL: 'https://x.test' } as any)).toBe('https://x.test/portal/trips');
  });
});
