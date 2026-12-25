import { describe, expect, it } from 'vitest';
import { flightProblem, missingFlightText, nextFlight, withMissing, type SegmentInput } from './flights';

const out: SegmentInput = { airline: 'Ethiopian', flightNo: 'ET 600', origin: 'ADD', destination: 'DXB', departAt: '2027-01-25T09:00:00Z', arriveAt: '2027-01-25T13:00:00Z', travelClass: 'Economy' };

describe('nextFlight', () => {
  it('leaves what is unknown empty', () => {
    expect(nextFlight([out])).toMatchObject({ origin: 'DXB', destination: '', flightNo: '' });
  });
});

describe('withMissing: the flight editor opens with every missing flight started', () => {
  const m = (legs: { origin: string; destination: string; date: string | null }[], flightNumbers = 'ET 600', tripType: 'RETURN' | 'MULTI_CITY' = 'MULTI_CITY') => ({ tripType, returnDate: null, flightNumbers, legs });
  it('the way back, with the offered flight number and planned day', () => {
    expect(withMissing([out], m([{ origin: 'DXB', destination: 'ADD', date: '2027-02-04' }], 'ET 600, ET 601', 'RETURN'))[1]).toEqual({
      airline: 'Ethiopian', flightNo: 'ET 601', origin: 'DXB', destination: 'ADD', departAt: '', arriveAt: '', travelClass: 'Economy', added: true, planned: '2027-02-04',
    });
  });
  it('all missing legs, in travel order around the booked flights', () => {
    const home = { ...out, origin: 'BKK', destination: 'ADD', departAt: '2027-02-04T09:00:00Z', arriveAt: '2027-02-04T19:00:00Z' };
    const list = withMissing([out, home], m([{ origin: 'DXB', destination: 'BKK', date: '2027-01-30' }]));
    expect(list.map((f) => `${f.origin}-${f.destination}${f.added ? '+' : ''}`)).toEqual(['ADD-DXB', 'DXB-BKK+', 'BKK-ADD']);
  });
  it('an old multi-city trip with unknown flights gets one empty flight; a complete trip none', () => {
    expect(withMissing([out], m([]))).toHaveLength(2);
    expect(withMissing([out], null)).toHaveLength(1);
  });
  it('names the missing flights', () => {
    expect(missingFlightText(m([{ origin: 'DXB', destination: 'BKK', date: '2027-01-30' }, { origin: 'BKK', destination: 'ADD', date: null }]))).toBe('This is a multi-city trip, but these flights are not on the sale: DXB → BKK (30/01/2027), BKK → ADD.');
  });
});

describe('flightProblem', () => {
  const back = { ...out, flightNo: 'ET 601', origin: 'DXB', destination: 'ADD', departAt: '2027-02-04T15:00:00Z', arriveAt: '2027-02-04T19:00:00Z' };
  it('accepts a complete trip in order', () => expect([flightProblem([out, back], 0), flightProblem([out, back], 1)]).toEqual([null, null]));
  it.each([
    ['no times', { departAt: '' }],
    ['no flight number', { flightNo: '' }],
    ['bad airport', { destination: 'AD' }],
    ['same airports', { destination: 'DXB' }],
    ['arrives before it leaves', { arriveAt: '2027-02-04T14:00:00Z' }],
    ['leaves before the previous flight lands', { departAt: '2027-01-25T10:00:00Z' }],
  ])('%s', (_n, over) => expect(flightProblem([out, { ...back, ...over }], 1)).toEqual(expect.any(String)));
});
