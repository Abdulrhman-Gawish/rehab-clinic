import { firstNameOf } from './person-name.util.js';

describe('firstNameOf', () => {
  it.each([
    ['Laila Ahmed Hassan', 'Laila'],
    ['  Laila   Ahmed ', 'Laila'],
    ['Laila', 'Laila'],
    ['ليلى أحمد', 'ليلى'],
    ['محمد عبد الله', 'محمد'],
    ['عبدالرحمن محمد', 'عبدالرحمن'],
  ])('%s -> %s (the first word)', (name, expected) => {
    expect(firstNameOf(name)).toBe(expected);
  });

  it.each([
    ['عبد الرحمن محمد', 'عبد الرحمن'],
    ['أبو بكر علي', 'أبو بكر'],
    ['ابو بكر', 'ابو بكر'],
    ['Abdel Rahman Ali', 'Abdel Rahman'],
    ['abdul karim', 'abdul karim'],
    ['Abd El Rahman Ali', 'Abd El Rahman'],
    ['Abu Bakr', 'Abu Bakr'],
    ['El Sayed Mahmoud', 'El Sayed'],
  ])('%s -> %s (a compound first name)', (name, expected) => {
    expect(firstNameOf(name)).toBe(expected);
  });

  it('a prefix alone, or with only an article after it, is kept as written', () => {
    expect(firstNameOf('Abdel')).toBe('Abdel');
    expect(firstNameOf('Abd El')).toBe('Abd El');
  });
});
