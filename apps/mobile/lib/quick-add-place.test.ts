import { describe, expect, it, vi } from 'vitest';
import type { Location, PlaceSuggestion } from '@do-done/shared';
import {
  attachQuickAddPlace,
  matchSavedPlaces,
  placeChipLabel,
  type PlaceWriter,
  type QuickAddPlace,
} from './quick-add-place';

const target: Location = {
  id: 'loc-target',
  user_id: 'u1',
  name: 'Target',
  address: '1 Main St, Springfield',
  latitude: 40,
  longitude: -74,
  radius_meters: 200,
  is_saved: true,
  created_at: '2026-11-01T00:00:00Z',
} as Location;

const office: Location = {
  ...target,
  id: 'loc-office',
  name: 'Office',
  address: '9 Market St',
};

const suggestion: PlaceSuggestion = {
  id: 'photon-1',
  name: 'Trader Joe’s',
  address: '22 Elm Ave',
  latitude: 40.1,
  longitude: -74.1,
};

function writer(overrides: Partial<PlaceWriter> = {}): PlaceWriter {
  return {
    create: vi.fn(async (input) => ({
      data: { ...target, ...input, id: 'loc-new' } as Location,
      error: null,
    })),
    linkTask: vi.fn(async () => ({ error: null })),
    ...overrides,
  };
}

describe('placeChipLabel', () => {
  it('says Place when nothing is picked', () => {
    expect(placeChipLabel(null)).toBe('Place');
  });

  it('names the place alone for arriving, the default', () => {
    expect(
      placeChipLabel({ kind: 'saved', location: target, trigger: 'enter' })
    ).toBe('Target');
  });

  it('says Leaving for the other direction', () => {
    expect(
      placeChipLabel({ kind: 'search', suggestion, trigger: 'exit' })
    ).toBe('Leaving Trader Joe’s');
  });
});

describe('matchSavedPlaces', () => {
  it('offers every saved place for an empty query', () => {
    expect(matchSavedPlaces([target, office], '  ')).toEqual([target, office]);
  });

  it('matches name or address, ignoring case', () => {
    expect(matchSavedPlaces([target, office], 'TAR')).toEqual([target]);
    expect(matchSavedPlaces([target, office], 'market')).toEqual([office]);
  });
});

describe('attachQuickAddPlace', () => {
  it('links a saved place without creating a location', async () => {
    const api = writer();
    const place: QuickAddPlace = { kind: 'saved', location: target, trigger: 'exit' };
    const { error } = await attachQuickAddPlace('task-1', place, api);
    expect(error).toBeNull();
    expect(api.create).not.toHaveBeenCalled();
    expect(api.linkTask).toHaveBeenCalledWith('task-1', 'loc-target', 'exit');
  });

  it('creates a searched place as one-off, then links it', async () => {
    const api = writer();
    const { error } = await attachQuickAddPlace(
      'task-1',
      { kind: 'search', suggestion, trigger: 'enter' },
      api
    );
    expect(error).toBeNull();
    expect(api.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Trader Joe’s',
        address: '22 Elm Ave',
        latitude: 40.1,
        longitude: -74.1,
        is_saved: false,
      })
    );
    expect(api.linkTask).toHaveBeenCalledWith('task-1', 'loc-new', 'enter');
  });

  it('leaves out an empty address rather than storing ""', async () => {
    const api = writer();
    await attachQuickAddPlace(
      'task-1',
      { kind: 'search', suggestion: { ...suggestion, address: '' }, trigger: 'enter' },
      api
    );
    expect(vi.mocked(api.create).mock.calls[0][0]).not.toHaveProperty('address');
  });

  it('does not link when the location insert fails', async () => {
    const api = writer({
      create: vi.fn(async () => ({ data: null, error: new Error('rls') })),
    });
    const { error } = await attachQuickAddPlace(
      'task-1',
      { kind: 'search', suggestion, trigger: 'enter' },
      api
    );
    expect(error?.message).toBe('rls');
    expect(api.linkTask).not.toHaveBeenCalled();
  });

  it('returns a thrown error instead of throwing', async () => {
    const api = writer({
      linkTask: vi.fn(async () => {
        throw new Error('offline');
      }),
    });
    const { error } = await attachQuickAddPlace(
      'task-1',
      { kind: 'saved', location: target, trigger: 'enter' },
      api
    );
    expect(error?.message).toBe('offline');
  });
});
