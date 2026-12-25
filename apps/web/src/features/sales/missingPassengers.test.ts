import { describe, expect, it } from 'vitest';
import { missingPassengers, type Passenger } from './api';

const people = (n: number) => Array.from({ length: n }, () => ({}) as Passenger);

describe('missingPassengers', () => {
  it('counts who is still to be added', () => expect(missingPassengers({ expectedPassengers: 4, passengers: people(1) })).toBe(3));
  it('is 0 when everyone is there, or more', () => {
    expect(missingPassengers({ expectedPassengers: 2, passengers: people(2) })).toBe(0);
    expect(missingPassengers({ expectedPassengers: 2, passengers: people(3) })).toBe(0);
  });
  it('is 0 when the sale has no expected number', () => expect(missingPassengers({ expectedPassengers: null, passengers: people(1) })).toBe(0));
});
