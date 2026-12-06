import { describe, expect, it } from 'vitest';
import { profileDisplayName, profileInitials } from './profile-name';

describe('profile name', () => {
  it('shows the name, with the surname when one is stored', () => {
    expect(profileDisplayName({ name: 'Alex', surname: '' })).toBe('Alex');
    expect(profileDisplayName({ name: 'Alex', surname: 'Meyer' })).toBe('Alex Meyer');
    expect(profileDisplayName(null)).toBe('');
  });
  it('takes the initials of what is stored', () => {
    expect(profileInitials({ name: 'alex', surname: '' })).toBe('A');
    expect(profileInitials({ name: 'Alex', surname: 'Meyer' })).toBe('AM');
    expect(profileInitials({ name: 'Šárka', surname: ' ' })).toBe('Š');
  });
});
