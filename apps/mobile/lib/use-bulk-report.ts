import { useCallback } from 'react';
import { Alert } from 'react-native';

import { useUndoToast } from '@/components/UndoToast';
import type { BulkWriteResult } from './task-queries';
import { bulkMessage } from './undo-write';

export interface BulkWords {
  /** Starts the toast: "Completed", "Scheduled". */
  done: string;
  /** Ends it: "for tomorrow". */
  rest?: string;
  /** For the alert when some did not land: "Couldn't reschedule 2 tasks". */
  verb: string;
}

/**
 * Say what a bulk write did, and offer to take it back.
 *
 * Rows that did not land have already gone back to their old values by the time
 * this runs. Without the alert that looks like the app undoing the action on
 * its own.
 */
export function useBulkReport() {
  const toast = useUndoToast();
  return useCallback(
    (write: Promise<BulkWriteResult>, words: BulkWords) => {
      void write.then(({ failed, landed, undo }) => {
        if (undo) {
          toast.show({
            message: bulkMessage(words.done, landed.map((t) => t.title), words.rest),
            undo: () =>
              undo().catch(() => {
                toast.show({
                  message: "Couldn't undo everything. Check your connection.",
                });
              }),
          });
        }
        if (failed > 0) {
          Alert.alert(
            `Couldn't ${words.verb} ${failed} task${failed > 1 ? 's' : ''}`,
            'Those tasks were left unchanged. Check your connection and try again.'
          );
        }
      });
    },
    [toast]
  );
}
