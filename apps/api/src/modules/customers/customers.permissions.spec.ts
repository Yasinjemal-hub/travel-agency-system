import 'reflect-metadata';
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { CustomersController } from './customers.controller';
import { PERMISSION_CHECK_KEY } from '../../common/decorators/require-permission.decorator';

/**
 * PermissionsGuard lets a route through when it has no @RequirePermission, so a future route added
 * without one would be open to every logged-in role. This test makes that impossible to miss, and
 * pins the exact permission each route needs (USR-04, table 3.8a).
 */
describe('CustomersController permissions', () => {
  const proto = CustomersController.prototype as any;
  const handlers = Object.getOwnPropertyNames(proto).filter(
    (n) => n !== 'constructor' && Reflect.getMetadata(METHOD_METADATA, proto[n]) !== undefined,
  );
  const required = (n: string) => Reflect.getMetadata(PERMISSION_CHECK_KEY, proto[n]);

  it('every route handler declares a permission', () => {
    expect(handlers).toHaveLength(14); // 14 handlers; getTimeline serves two paths (/history and /timeline)
    const missing = handlers.filter((n) => !required(n));
    expect(missing).toEqual([]);
  });

  it('every permission is on the CUSTOMERS area', () => {
    for (const n of handlers) expect([n, required(n).area]).toEqual([n, 'CUSTOMERS']);
  });

  it.each([
    ['findAll', 'READ'], ['findOne', 'READ'], ['getTimeline', 'READ'], ['getTelegramMessages', 'READ'], ['getTravelHistory', 'READ'],
    ['create', 'CREATE'],
    ['update', 'UPDATE'], ['setStatus', 'UPDATE'], ['generateTelegramLinkCode', 'UPDATE'], ['unlinkTelegram', 'UPDATE'], ['merge', 'UPDATE'],
    ['assignAgent', 'UPDATE'], ['sendEmail', 'UPDATE'],
    ['remove', 'DELETE'],
  ])('%s requires %s', (handler, action) => {
    expect(required(handler).action).toBe(action);
  });

  it('only administrators can hold the DELETE permission (table 3.8a)', () => {
    const { PERMISSION_MATRIX } = require('../../common/constants/permissions.matrix');
    const withDelete = Object.entries(PERMISSION_MATRIX).filter(([, v]: any) => v.CUSTOMERS?.includes('DELETE')).map(([r]) => r);
    expect(withDelete).toEqual(['ADMIN']);
  });

  it('route paths are what the API documents', () => {
    const paths = handlers.map((n) => Reflect.getMetadata(PATH_METADATA, proto[n])).flat().sort();
    expect(paths).toEqual(
      ['/', '/', ':id', ':id', ':id', ':id/history', ':id/status', ':id/telegram-link', ':id/telegram-link-code', ':id/telegram-messages', ':id/timeline', ':id/travel-history', 'merge', ':id/assign-agent', ':id/email'].sort(),
    );
  });
});
