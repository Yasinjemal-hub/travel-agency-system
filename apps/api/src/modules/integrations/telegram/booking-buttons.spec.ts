import { TicketStatus } from '@prisma/client';
import { departureButtons, parseBookingButton, paymentButtons, resolvedButtons, sameDeparture, tripsText } from './booking-buttons';
import { MENU, menuButton } from './contact-buttons';

const id = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

describe('buttons under reminders and resolved requests', () => {
  const at = new Date('2027-03-12T07:30:00Z');

  it('every button fits in 64 bytes and reads back; nothing else does', () => {
    const all = [...paymentButtons(id), ...departureButtons(id, at.getTime()), ...resolvedButtons(id)];
    expect(all.map((b) => parseBookingButton(b.data))).toEqual([
      { about: 'payment', kind: 'paid', id },
      { about: 'payment', kind: 'payhelp', id },
      { about: 'trip', kind: 'ready', id, departAt: at.getTime() / 1000 },
      { about: 'trip', kind: 'change', id, departAt: at.getTime() / 1000 },
      { about: 'case', kind: 'solved', id },
      { about: 'case', kind: 'unsolved', id },
    ]);
    for (const b of all) expect(Buffer.byteLength(b.data)).toBeLessThanOrEqual(64);
    for (const bad of [undefined, 5, '', `paid:${id} `, `paid:${id}:x`, `ready:${id}`, 'paid:1', `refund:${id}`, `solved:${id.toUpperCase()}`]) expect(parseBookingButton(bad)).toBeNull();
  });

  it('a flight that moved is not the one that was asked about', () => {
    const tap = parseBookingButton(departureButtons(id, at.getTime())[0].data) as { departAt: number };
    expect(sameDeparture(tap.departAt, at)).toBe(true);
    expect(sameDeparture(tap.departAt, new Date(at.getTime() + 60_000))).toBe(false);
  });

  it('the longest list of trips still fits in one Telegram message', () => {
    const segment = { origin: 'ADD', destination: 'DXB', flightNo: 'X'.repeat(20), departAt: at };
    const trip = { reference: 'S'.repeat(20), pnr: 'P'.repeat(20), ticketStatus: TicketStatus.PAID, segments: Array(16).fill(segment) };
    const text = tripsText(Array(5).fill(trip), true);
    expect(text.length).toBeLessThan(4096);
    expect(text).toContain('and 10 more flights');
  });
});

describe('menu', () => {
  it('a menu button is recognised with and without the invisible emoji character', () => {
    for (const k of Object.keys(MENU) as Array<keyof typeof MENU>) {
      expect(menuButton(MENU[k])).toBe(k);
      expect(menuButton(MENU[k].replace(/\ufe0f/g, ''))).toBe(k);
    }
    for (const t of ['', 'My trips', 'hello']) expect(menuButton(t)).toBeNull();
  });
});
