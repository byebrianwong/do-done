/**
 * The permission ask for a location reminder, shared by the two places that
 * set one: the task editor's sheet (LocationReminderSheet) and the quick-add
 * Place chip.
 *
 * It explains before the OS asks, because the Android background grant is a
 * trip to system settings and makes no sense without context. A user who
 * already holds every grant sees nothing at all.
 */

import { Alert, Linking, Platform } from 'react-native';
import {
  hasGeofencePermissions,
  requestGeofencePermissions,
  type GeofencePermissionError,
} from './geofencing';

/**
 * Explain before the OS asks. Resolves true if the user agreed to continue —
 * we still have to survive the real system prompts after this.
 */
function primeForPermission(): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      'Remind you at a place',
      Platform.OS === 'android'
        ? "DoDone needs location access that works in the background, so a reminder can reach you when the app is closed.\n\nAndroid asks for this in two steps — the second one opens your settings, where you'll need to pick “Allow all the time”."
        : 'DoDone needs location access that works in the background, so a reminder can reach you when the app is closed.',
      [
        { text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Continue', onPress: () => resolve(true) },
      ],
      // Android dismisses an alert on an outside tap without calling any
      // button. Without this the promise would never settle.
      { cancelable: true, onDismiss: () => resolve(false) }
    );
  });
}

function explainDenial(error: GeofencePermissionError | undefined) {
  if (error === 'unsupported_runtime') {
    Alert.alert(
      'Not available here',
      'Location reminders need a full build of the app — they can’t run in Expo Go.'
    );
    return;
  }
  if (error === 'notifications_denied') {
    Alert.alert(
      'Notifications are off',
      'Location reminders arrive as notifications, so DoDone needs permission to send them.',
      [
        { text: 'Not now', style: 'cancel' },
        { text: 'Open settings', onPress: () => void Linking.openSettings() },
      ]
    );
    return;
  }
  Alert.alert(
    'Location access needed',
    error === 'background_denied'
      ? 'DoDone can see your location while it’s open, but a reminder has to reach you when it isn’t. Choose “Allow all the time” to finish setting this up.'
      : 'Without location access DoDone can’t tell when you’ve arrived somewhere.',
    [
      { text: 'Not now', style: 'cancel' },
      { text: 'Open settings', onPress: () => void Linking.openSettings() },
    ]
  );
}

/**
 * True once every grant a location reminder needs is held, asking for any that
 * are missing. Call it only from a tap that sets a reminder: never on open,
 * and never to remove one.
 */
export async function ensureLocationReminderPermission(): Promise<boolean> {
  if (await hasGeofencePermissions()) return true;
  if (!(await primeForPermission())) return false;

  const { granted, error } = await requestGeofencePermissions();
  if (!granted) {
    explainDenial(error);
    return false;
  }
  return true;
}
