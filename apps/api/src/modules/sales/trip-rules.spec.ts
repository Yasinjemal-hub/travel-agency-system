import { missingFlight } from './trip-rules';

const inquiry = (tripType: string, over: object = {}) =>
  ({ tripType, origin: 'ADD', destination: 'DXB', legs: null, returnDate: tripType === 'RETURN' ? new Date('2027-02-04') : null, options: [{ totalPrice: '100', flightNumbers: 'ET 600, ET 601' }], ...over }) as any;
const out = { origin: 'ADD', destination: 'DXB' };
const back = { origin: 'DXB', destination: 'ADD' };
const check = (inq: any, segments: any[], subtotal = '100') => missingFlight({ subtotal, inquiry: inq, segments });

describe('missingFlight (INQ-01, SAL-01): a sale made from an inquiry carries every flight of the trip', () => {
  it('a return trip with only the way out: the way back is missing, with what is known about it', () => {
    expect(check(inquiry('RETURN'), [out])).toEqual({ tripType: 'RETURN', returnDate: '2027-02-04', flightNumbers: 'ET 600, ET 601', legs: [{ origin: 'DXB', destination: 'ADD', date: '2027-02-04' }] });
  });
  it('a connecting way out is still only the way out', () => {
    expect(check(inquiry('RETURN'), [{ origin: 'ADD', destination: 'DOH' }, { origin: 'DOH', destination: 'DXB' }])).not.toBeNull();
  });
  it('a return trip that leaves the destination again is complete, also to another airport', () => {
    expect(check(inquiry('RETURN'), [out, back])).toBeNull();
    expect(check(inquiry('RETURN'), [out, { origin: 'DXB', destination: 'DIR' }])).toBeNull();
  });
  it('a multi-city trip recorded without its flights needs at least two', () => {
    expect(check(inquiry('MULTI_CITY'), [out])).toMatchObject({ tripType: 'MULTI_CITY', returnDate: null, legs: [] });
    expect(check(inquiry('MULTI_CITY'), [out, { origin: 'DXB', destination: 'BKK' }])).toBeNull();
  });
  describe('multi-city with its planned flights: ADD - DXB - BKK - ADD', () => {
    const legs = [
      { origin: 'ADD', destination: 'DXB', date: '2027-01-25' },
      { origin: 'DXB', destination: 'BKK', date: '2027-01-30' },
      { origin: 'BKK', destination: 'ADD', date: '2027-02-04' },
    ];
    const missing = (segments: any[]) => check(inquiry('MULTI_CITY', { legs }), segments)?.legs.map((l) => `${l.origin}-${l.destination}`) ?? [];
    const seg = (route: string) => ({ origin: route.slice(0, 3), destination: route.slice(4) });
    it.each([
      ['only the first flight', ['ADD-DXB'], ['DXB-BKK', 'BKK-ADD']],
      ['a connection is not another leg', ['ADD-DOH', 'DOH-DXB', 'DXB-BKK'], ['BKK-ADD']],
      ['the middle flight is missing', ['ADD-DXB', 'BKK-ADD'], ['DXB-BKK']],
      ['all flights', ['ADD-DXB', 'DXB-BKK', 'BKK-ADD'], []],
      ['all flights, one through another airport of the city', ['ADD-DWC', 'DWC-BKK', 'BKK-ADD'], []],
      ['all flights, with a connection on the way home', ['ADD-DXB', 'DXB-BKK', 'BKK-DEL', 'DEL-ADD'], []],
    ])('%s', (_n, segments, expected) => expect(missing(segments.map(seg))).toEqual(expected));
  });

  it('one-way and direct sales are never held back', () => {
    expect(check(inquiry('ONE_WAY'), [out])).toBeNull();
    expect(check(null, [out])).toBeNull();
  });
  it('is not enforced once staff changed the price (the trip may have changed too)', () => expect(check(inquiry('RETURN'), [out], '60')).toBeNull());
});
