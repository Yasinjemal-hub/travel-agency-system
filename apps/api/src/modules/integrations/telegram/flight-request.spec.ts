import { calendarKeyboard, earliestDay, fromCode, isOldRequest, labelled, nextStep, parseRequestTap, peopleKeyboard, placeKeyboard, PLACES_PER_PAGE, requestText, tripKeyboard, typedDay, typedTrip } from './flight-request';

const id = '0b7e6a52-3c1d-4e8f-9a2b-1c2d3e4f5a6b';
const FROM = 'From: Addis Ababa (ADD)';
const TO = 'To: Dubai (DXB)';
const places = Array.from({ length: PLACES_PER_PAGE + 2 }, (_, i) => ({ iataCode: `AA${String.fromCharCode(65 + i)}`, city: `City ${i}` }));
type Keyboard = { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> };
const flat = (k: Keyboard) => k.inline_keyboard.flat();
const texts = (k: Keyboard) => flat(k).map((b) => b.text);
const taps = (k: Keyboard) => flat(k).map((b) => parseRequestTap(b.callback_data)!);

describe('flight request: the questions', () => {
  it('asks for a return date only for a return flight', () => {
    const steps = (trip: string) => {
      const answers: string[] = [];
      const seen: string[] = [];
      for (let s = nextStep(answers); s; s = nextStep(answers)) {
        seen.push(s);
        answers.push(labelled(s, s === 'trip' ? trip : 'x'));
      }
      return seen;
    };
    expect(steps('One way')).toEqual(['from', 'to', 'trip', 'depart', 'people']);
    expect(steps('Return')).toEqual(['from', 'to', 'trip', 'depart', 'back', 'people']);
  });

  it('understands a written trip type and day', () => {
    expect(['one way', 'Oneway', 'no return', 'single', 'Return', 'round trip', 'hello'].map(typedTrip)).toEqual(['One way', 'One way', 'One way', 'One way', 'Return', 'Return', null]);
    expect(['5/3/2027', '05/03/2027', '31/02/2027', '12 March'].map(typedDay)).toEqual(['2027-03-05', '2027-03-05', null, null]);
  });

  it('the return cannot be before the departure, and nothing before today', () => {
    const answers = [FROM, TO, 'Trip: Return', 'Departure: 15/03/2027'];
    expect(earliestDay('depart', answers, '2027-01-01')).toBe('2027-01-01');
    expect(earliestDay('back', answers, '2027-01-01')).toBe('2027-03-15');
    expect(earliestDay('back', [...answers.slice(0, 3), 'Departure: in spring'], '2027-01-01')).toBe('2027-01-01');
  });

  it('knows the departure airport only when it came from the list', () => {
    expect([fromCode([FROM]), fromCode(['From: my village']), fromCode([])]).toEqual(['ADD', null, null]);
  });
});

describe('flight request: the buttons', () => {
  it('destinations come in pages', () => {
    const first = placeKeyboard(id, 'to', places, 0);
    expect(texts(first).slice(0, 2)).toEqual(['City 0 (AAA)', 'City 1 (AAB)']);
    expect(texts(first).slice(-2)).toEqual(['More ▸', 'Cancel this request']);
    expect(texts(placeKeyboard(id, 'to', places, 1))).toEqual(['City 8 (AAI)', 'City 9 (AAJ)', '◂ Back', 'Cancel this request']);
    expect(placeKeyboard(id, 'to', places, 99)).toEqual(placeKeyboard(id, 'to', places, 1)); // the list got shorter
    expect(texts(placeKeyboard(id, 'to', [], 0))).toEqual(['Cancel this request']);
    expect(taps(first)[0]).toEqual({ requestId: id, kind: 'place', step: 'to', code: 'AAA' });
  });

  it('the calendar offers no day before the first one, and no month without a day to pick', () => {
    const k = calendarKeyboard(id, 'depart', '2027-03', '2027-03-15');
    const days = taps(k).flatMap((t) => (t.kind === 'day' ? [t.day] : []));
    expect([days[0], days.at(-1), days.length]).toEqual(['2027-03-15', '2027-03-31', 17]);
    expect(taps(k).filter((t) => t.kind === 'month')).toEqual([{ requestId: id, kind: 'month', step: 'depart', month: '2027-04' }]);
    expect(calendarKeyboard(id, 'depart', '2020-01', '2027-03-15')).toEqual(k); // an old button
    expect(taps(calendarKeyboard(id, 'depart', '2099-01', '2027-03-15')).filter((t) => t.kind === 'month')).toEqual([{ requestId: id, kind: 'month', step: 'depart', month: '2028-01' }]);
    // 1 March 2027 is a Monday: week rows have seven cells and the first one is a past day
    expect(k.inline_keyboard.slice(1, -1).every((r) => r.length === 7)).toBe(true);
    expect(calendarKeyboard(id, 'depart', '2027-05', '2027-03-15').inline_keyboard[2].map((b) => b.text)).toEqual(['·', '·', '·', '·', '·', '1', '2']);
  });

  it('stays within what Telegram accepts', () => {
    const all = [placeKeyboard(id, 'from', places, 1, true), tripKeyboard(id), calendarKeyboard(id, 'depart', '2027-08', '2027-01-01'), calendarKeyboard(id, 'back', '2027-08', '2027-01-01'), peopleKeyboard(id)];
    for (const k of all) {
      expect(flat(k).length).toBeLessThanOrEqual(100);
      for (const b of flat(k)) {
        expect(Buffer.byteLength(b.callback_data)).toBeLessThanOrEqual(64);
        expect(b.text.trim()).not.toBe('');
        expect(parseRequestTap(b.callback_data)).not.toBeNull();
      }
    }
  });

  it('only data it made itself is read', () => {
    for (const bad of [undefined, `req:${id}:7`, `req:${id}:`, 'req:1:x', `req:${id}:to:dxb`, `req:${id}:depart:20270231`, `req:${id}:depart:m202713`, `req:${id}:trip:both`]) expect(parseRequestTap(bad)).toBeNull();
    expect(parseRequestTap(`req:${id}:2`)).toEqual({ requestId: id, kind: 'people', step: 'people', people: 2 });
    expect(parseRequestTap(`req:${id}:x`)).toEqual({ requestId: id, kind: 'cancel' });
  });
});

describe('flight request: what staff read', () => {
  it('shows whether the request was finished', () => {
    expect(requestText([FROM, TO])).toBe(`New flight request (not finished)\n${FROM}\n${TO}`);
    const whole = [FROM, TO, 'Trip: One way', 'Departure: 15/03/2027', 'Passengers: 2'];
    expect(requestText(whole)).toBe(`New flight request\n${whole.join('\n')}`);
  });

  it('a request from before the buttons keeps its own labels', () => {
    expect([isOldRequest([]), isOldRequest([FROM]), isOldRequest(['ADD to DXB'])]).toEqual([false, false, true]);
    expect(requestText(['ADD to DXB', '12 March'])).toBe('New flight request (not finished)\nRoute: ADD to DXB\nDates: 12 March');
  });
});
