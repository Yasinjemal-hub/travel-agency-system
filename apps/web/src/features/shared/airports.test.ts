import { describe, expect, it } from 'vitest';
import { airportLabel, airportOptions } from './airports';

const ADD = { iataCode: 'ADD', city: 'Addis Ababa', name: 'Bole International Airport', country: 'Ethiopia' };

// INQ-02: typing "ADD" or "Addis" finds Addis Ababa Bole (ADD).
describe('airport options', () => {
  it('shows the code, the city, the country and the airport name', () => {
    expect(airportLabel(ADD)).toBe('ADD · Addis Ababa, Ethiopia (Bole International Airport)');
  });
  it('lists what the server found, with the IATA code as the stored value', () => {
    expect(airportOptions([ADD], 'Addis')).toEqual([{ value: 'ADD', label: airportLabel(ADD) }]);
    expect(airportOptions([ADD], 'add')).toHaveLength(1);
  });
  it('still accepts a code that is not in the list, as the form did before', () => {
    expect(airportOptions([], ' cai ')).toEqual([{ value: 'CAI', label: 'CAI · use this code (not in the list)' }]);
    expect(airportOptions([], 'Cairo')).toEqual([]);
    expect(airportOptions([], '')).toEqual([]);
  });
});
