import { randomUUID } from 'crypto';
import { askText, CHOICE_PREFIX, choiceText, noneText, OfferedOption, optionButtons, parseOptionButton, parseRequestButton, requestButtons, stillOffered } from './option-buttons';

const option = (over: Partial<OfferedOption> = {}): OfferedOption => ({
  id: randomUUID(),
  airline: 'Ethiopian Airlines',
  flightNumbers: 'ET 600',
  departAt: new Date('2026-12-20T05:00:00Z'),
  arriveAt: new Date('2026-12-20T09:00:00Z'),
  totalPrice: '71250.00',
  currency: 'ETB',
  baggage: null,
  conditions: null,
  expiresAt: null,
  ...over,
});

describe('price options as buttons (INQ-05)', () => {
  it('one button per option, numbered as in the message, with the price before the airline', () => {
    const made = optionButtons([option(), option({ airline: 'Emirates', totalPrice: '600.5', currency: 'USD' })]);
    expect(made.map((b) => b.text)).toEqual(['Option 1: 71,250 ETB, Ethiopian Airlines', 'Option 2: 600.50 USD, Emirates']);
  });

  it("the data fits Telegram's 64 bytes and reads back", () => {
    const o = option();
    const buttons = optionButtons(Array.from({ length: 100 }, () => o));
    for (const b of buttons) expect(Buffer.byteLength(b.data)).toBeLessThanOrEqual(64);
    expect(parseOptionButton(buttons[99].data)).toMatchObject({ number: 100, optionId: o.id });
  });

  it.each([undefined, null, 5, '', 'opt:1', 'opt:1:x:0123456789', `opt:1:${randomUUID()}`, `x${optionButtons([option()])[0].data}`])('refuses other data: %s', (data) => {
    expect(parseOptionButton(data)).toBeNull();
  });

  it('an option is still offered until something the customer read changes, or its price runs out', () => {
    const o = option({ conditions: 'No refund' });
    const { terms } = parseOptionButton(optionButtons([o])[0].data)!;
    expect(stillOffered({ ...o, totalPrice: '71250' }, terms)).toBe(true); // the same price, written differently
    expect(stillOffered({ ...o, conditions: 'No refund\n[Price override: calculated 1.00; reason: x]' }, terms)).toBe(true); // staff only
    for (const change of [{ totalPrice: '71251' }, { currency: 'USD' }, { departAt: o.arriveAt }, { flightNumbers: 'ET 602' }, { baggage: '1 bag' }, { conditions: 'Refund' }]) expect(stillOffered({ ...o, ...change }, terms)).toBe(false);
    const expiring = option({ expiresAt: new Date('2026-12-01T00:00:00Z') });
    const its = parseOptionButton(optionButtons([expiring])[0].data)!.terms;
    expect([stillOffered(expiring, its, new Date('2026-11-30T00:00:00Z')), stillOffered(expiring, its, new Date('2026-12-01T00:00:00Z'))]).toEqual([true, false]);
  });

  it('the two requests under the options fit, read back, and are not taken for an option', () => {
    const id = randomUUID();
    const buttons = requestButtons(id);
    expect(buttons.map((b) => parseRequestButton(b.data))).toEqual([{ kind: 'ask', inquiryId: id }, { kind: 'none', inquiryId: id }]);
    for (const b of buttons) {
      expect(Buffer.byteLength(b.data)).toBeLessThanOrEqual(64);
      expect(parseOptionButton(b.data)).toBeNull();
    }
    for (const bad of [undefined, '', 'ask:', 'ask:x', `other:${id}`, `ask:${id}x`]) expect(parseRequestButton(bad)).toBeNull();
  });

  it('"none" takes the place of a choice; a question does not', () => {
    expect(noneText('INQ-1').startsWith(CHOICE_PREFIX('INQ-1'))).toBe(true);
    expect(askText('INQ-1').startsWith(CHOICE_PREFIX('INQ-1'))).toBe(false);
  });

  it('staff read which option, flight and price; an outdated offer never quotes the new price', () => {
    expect(choiceText('INQ-1', 2, option(), true)).toBe('[INQ-1] I choose option 2: Ethiopian Airlines (ET 600), departs 20 Dec 2026, 08:00, 71,250 ETB.');
    expect(choiceText('INQ-1', 2, option(), false)).not.toContain('71,250');
  });
});
