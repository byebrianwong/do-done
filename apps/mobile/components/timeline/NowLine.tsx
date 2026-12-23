/**
 * The current-time line across today's column.
 *
 * It keeps its own clock, ticking on the minute, so the rest of the timeline
 * does not re-render once a minute to move one line.
 */
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';

import { clockMinutes, minutesToY } from '@/lib/timeline-layout';
import { makeStyles } from '@/lib/use-theme';

export function NowLine({ hourHeight }: { hourHeight: number }) {
  const styles = useStyles();
  const [minutes, setMinutes] = useState(() => clockMinutes(new Date()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const now = new Date();
      // Wake just after the next minute starts.
      const wait = (60 - now.getSeconds()) * 1000 - now.getMilliseconds() + 50;
      timer = setTimeout(() => {
        setMinutes(clockMinutes(new Date()));
        schedule();
      }, wait);
    };
    schedule();
    return () => clearTimeout(timer);
  }, []);

  return (
    <View
      pointerEvents="none"
      style={[styles.line, { top: minutesToY(minutes, hourHeight) - 1 }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={styles.dot} />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  line: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 2,
    backgroundColor: c.danger,
    zIndex: 20,
  },
  dot: {
    position: 'absolute',
    left: -4,
    top: -3,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: c.danger,
  },
}));
