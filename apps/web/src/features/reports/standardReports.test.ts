import { describe, expect, it } from 'vitest';
// read as text: importing the service would pull in NestJS and Prisma
import src from '../../../../api/src/modules/reports/standard-reports.service.ts?raw';
import { STANDARD_REPORTS } from './standardReports';

describe('standard report menu', () => {
  it('has the same keys and roles as the API', () => {
    const api = [...src.matchAll(/^ {2}'([a-z-]+)': \{ title: '[^']+', roles: \[([^\]]+)\]/gm)].map((m) => [m[1], m[2].split(',').map((r) => r.trim()).sort()]);
    expect(api).toHaveLength(8);
    expect(STANDARD_REPORTS.map((r) => [r.key, [...r.roles].sort()])).toEqual(api);
  });
});
