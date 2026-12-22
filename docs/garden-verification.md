# Checking the garden on a phone

The garden's phone half has only been seen on the iOS simulator, in a debug
build, where GL is drawn in software. Nothing here has run on Android. This
is the order to check it in once a build with expo-gl is installed.

## Before you start

- The `garden_days` migration (`20261206000001`) must be applied to the
  project the build talks to. Until it is, the app correctly says "Couldn't
  load your garden".
- The account needs some finished tasks. The migration backfills days from
  existing `completed_at` values, so an account with history arrives with a
  garden.

## The Today strip and the full garden (iOS and Android)

1. Open the Agenda tab. A garden strip sits at the top of Today, with
   "N days worked" in its corner.
2. Note how long it takes to appear after launch. On the simulator it took
   several seconds, almost all of it shader compiling on the first frame. On a
   phone it should be well under a second. If it isn't, that needs fixing
   before release.
3. The strip is a still picture, so nothing in it moves. Quit and reopen the
   app: the picture is there at once, before the tasks have loaded.
4. Tap it. The full garden opens: flowers sway, butterflies move (from day 7).
   Drag sideways: it should turn smoothly. On
   the simulator it turns, at about one frame every two seconds.
5. Pinch on one flower near the edge. It should grow and stay between your
   fingers. Move both fingers: the garden follows. Lift one finger first: the
   garden must not jump. Pinch back out: it ends on the whole garden, centred.
   The caption panel must not slide away during any of this.
6. Finish a task, then go back to Today. Within a couple of seconds the day
   count includes today if it didn't before.
7. Turn on Reduce Motion. The garden still draws, and stays still. Force-quit
   and reopen the app a few times: the strip must never stay blank or solid
   magenta.
8. Leave the full garden open for five minutes, then close it and finish a task.
   Both must respond at once. On Android, also drag, pinch and go in and out of
   zen mode: the wait for each frame can block JS for a moment there (`glDrawn`
   in `lib/garden-gl.ts`), and that has not been tried on a phone.
9. Open and close the full garden ten times quickly. Nothing may crash or hang:
   each close removes a scene that may still be drawing.

## Zen mode (iOS and Android)

1. In the full garden, tap the garden. The caption panel slides down, the status
   bar and the close button go, and the garden glides to the middle of the
   screen. It should be smooth: this is the most the phone draws at once.
2. Leave it alone for half a minute. The camera drifts slowly to one side. The
   one button left, top right, dims after a few seconds and stays readable.
3. Drag sideways. The garden turns, and the panel does not come back.
4. Tap the garden, then go in again and use the button instead. Both bring the
   panel back.
5. Android: in zen mode press back. The panel comes back. Press it again and the
   garden closes.
6. Turn on Reduce Motion. Going in and out changes at once, with no drift.
7. Look along the left and right edges for pale triangles in the grass. The
   simulator's software GL leaves small ones. A phone should show none.

## The Garden widget (Android only)

1. Long-press the home screen, add "DoDone — Garden".
2. Before the app has drawn a picture it says "Open DoDone to grow your
   garden". Open the app and go back to the home screen: within a few
   seconds the widget shows the garden.
3. Resize the widget. The app redraws the picture at the new size the next
   time it is open; until then the old picture is scaled to cover the cell.
4. Tap the widget. The full garden opens.
5. Sign out. The widget goes back to "Open DoDone to grow your garden".

What to look for if the widget stays empty after the app has been open:

- The picture is taken by an invisible GL view mounted at the root
  (`GardenWidgetSnapshot`). Some Android GPUs don't draw a GL surface that is
  almost transparent. If `takeSnapshotAsync` returns a blank image, try
  opacity 1 behind the content instead of 0.01.
- `ImageWidget` loads `file://` paths through `BitmapFactory.decodeFile`. A
  path with a scheme the library doesn't strip will fail silently.

## Known limits

- The widget only changes while the app runs. A garden that starts wilting
  while DoDone stays closed shows it at the next launch.
- Shadow maps are off on the phone (expo-gl fails with them on). The garden
  draws a soft round shadow under each plant instead.
