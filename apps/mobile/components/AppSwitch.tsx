import React from 'react';
import { Switch, type SwitchProps } from 'react-native';

import { useColors } from '@/lib/use-theme';

/**
 * The app's on/off switch. Use it instead of React Native's `Switch`.
 *
 * Each screen used to colour the track and leave the knob alone, and Android's
 * default knob is teal. White is the iOS default, so both platforms match.
 */
export function AppSwitch(props: SwitchProps) {
  const c = useColors();
  return (
    <Switch
      trackColor={{ true: c.accentFill, false: c.borderStrong }}
      thumbColor={c.onAccent}
      ios_backgroundColor={c.borderStrong}
      {...props}
    />
  );
}
