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
  it('shows nothing for an empty or whitespace-only name', () => {
    expect(profileDisplayName({ name: '', surname: '' })).toBe('');
    expect(profileInitials({ name: '', surname: '' })).toBe('');
    expect(profileDisplayName({ name: '   ', surname: '\t' })).toBe('');
    expect(profileInitials({ name: '   ', surname: undefined })).toBe('');
  });
  it('keeps a name of several words whole, one letter per stored part', () => {
    expect(profileDisplayName({ name: ' Anna Marie ', surname: 'Nováková' })).toBe(
      'Anna Marie Nováková'
    );
    expect(profileInitials({ name: 'anna marie', surname: 'nováková' })).toBe('AN');
  });
  it('handles a Japanese name', () => {
    expect(profileDisplayName({ name: '太郎', surname: '山田' })).toBe('太郎 山田');
    expect(profileInitials({ name: '太郎', surname: '山田' })).toBe('太山');
  });
  it('takes a whole emoji as the first letter, never half of it', () => {
    expect(profileInitials({ name: '😀Alex', surname: '' })).toBe('😀');
    expect(profileInitials({ name: 'Alex', surname: '🚀 Rocket' })).toBe('A🚀');
  });
});
