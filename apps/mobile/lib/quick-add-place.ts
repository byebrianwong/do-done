/**
 * The place reminder a quick-add task will be created with.
 *
 * Quick-add has no task yet when the user picks a place, so the pick is held
 * as a draft and written after the task exists. The order is forced, the same
 * way it is for a voice note: a `task_locations` row points at a `task_id`.
 *
 * Pure apart from the API handed in, so the node suite covers it.
 */

import {
  DEFAULT_LOCATION_RADIUS_METERS,
  type CreateLocationInput,
  type Location,
  type PlaceSuggestion,
  type TriggerType,
} from '@do-done/shared';

/** Where to remind, and on which side of the boundary. */
export type QuickAddPlace =
  | { kind: 'saved'; location: Location; trigger: TriggerType }
  | { kind: 'search'; suggestion: PlaceSuggestion; trigger: TriggerType };

/** The name the chip and the notification use. */
export function placeName(place: QuickAddPlace): string {
  return place.kind === 'saved' ? place.location.name : place.suggestion.name;
}

/**
 * The chip's label once a place is picked. Leaving is said out loud; arriving
 * is the default, so the place name alone means "when I get there".
 */
export function placeChipLabel(place: QuickAddPlace | null): string {
  if (!place) return 'Place';
  const name = placeName(place);
  return place.trigger === 'exit' ? `Leaving ${name}` : name;
}

/**
 * Saved places matching what is typed, by name or address. An empty query
 * offers them all, since a saved place is one the user chose to keep.
 */
export function matchSavedPlaces(places: Location[], query: string): Location[] {
  const q = query.trim().toLowerCase();
  if (!q) return places;
  return places.filter(
    (p) =>
      p.name.toLowerCase().includes(q) ||
      (p.address ?? '').toLowerCase().includes(q)
  );
}

/** The two calls on `LocationsApi` an attach needs. */
export interface PlaceWriter {
  create(
    input: CreateLocationInput
  ): Promise<{ data: Location | null; error: Error | null }>;
  linkTask(
    taskId: string,
    locationId: string,
    trigger: TriggerType
  ): Promise<{ error: Error | null }>;
}

/**
 * Link the picked place to a task that now exists.
 *
 * A searched place becomes a one-off location first (`is_saved: false`), the
 * same row the task editor's sheet creates: geofenced, hidden from the pickers,
 * and deleted by the database when its last link goes. A saved place is only
 * linked.
 *
 * Never throws. The task is already created, so a failure here costs the
 * reminder and nothing else, and the caller says so.
 */
export async function attachQuickAddPlace(
  taskId: string,
  place: QuickAddPlace,
  api: PlaceWriter
): Promise<{ error: Error | null }> {
  try {
    let locationId: string;
    if (place.kind === 'saved') {
      locationId = place.location.id;
    } else {
      const { suggestion } = place;
      const { data, error } = await api.create({
        name: suggestion.name.slice(0, 200),
        latitude: suggestion.latitude,
        longitude: suggestion.longitude,
        radius_meters: DEFAULT_LOCATION_RADIUS_METERS,
        is_saved: false,
        ...(suggestion.address ? { address: suggestion.address.slice(0, 500) } : {}),
      });
      if (error || !data) return { error: error ?? new Error('Location was not created') };
      locationId = data.id;
    }
    const { error } = await api.linkTask(taskId, locationId, place.trigger);
    return { error };
  } catch (e) {
    return { error: e instanceof Error ? e : new Error(String(e)) };
  }
}
