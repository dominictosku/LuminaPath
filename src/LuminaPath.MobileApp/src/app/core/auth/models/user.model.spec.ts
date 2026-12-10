import { canEditCatalog, hasAdminRole } from './user.model';

describe('hasAdminRole', () => {
  it('is false when roles are empty / null / undefined', () => {
    expect(hasAdminRole(null)).toBe(false);
    expect(hasAdminRole(undefined)).toBe(false);
    expect(hasAdminRole([])).toBe(false);
  });

  it('matches "Administrator" case-insensitively', () => {
    expect(hasAdminRole(['Administrator'])).toBe(true);
    expect(hasAdminRole(['administrator'])).toBe(true);
    expect(hasAdminRole(['ADMINISTRATOR'])).toBe(true);
  });

  it('returns false for non-admin roles', () => {
    expect(hasAdminRole(['Editor'])).toBe(false);
    expect(hasAdminRole(['Admin'])).toBe(false);
    expect(hasAdminRole(['User'])).toBe(false);
    expect(hasAdminRole(['Member', 'Contributor'])).toBe(false);
  });
});

describe('canEditCatalog', () => {
  it('is true for both Administrator and Editor', () => {
    expect(canEditCatalog(['Editor'])).toBe(true);
    expect(canEditCatalog(['Administrator'])).toBe(true);
  });

  it('is false when no editor / admin role is present', () => {
    expect(canEditCatalog([])).toBe(false);
    expect(canEditCatalog(null)).toBe(false);
    expect(canEditCatalog(['Admin', 'User'])).toBe(false);
    expect(canEditCatalog(['User', 'Contributor'])).toBe(false);
  });
});
