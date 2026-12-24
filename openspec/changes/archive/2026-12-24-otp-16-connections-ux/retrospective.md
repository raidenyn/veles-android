# Retrospective

## Wins
- The whole-branch review found four real defects the green test suite missed (lost results on leaving the screen,
  off-screen notice, reopening dialog, content under the navigation bar); each was reproduced by a test first.
- The device run with a computer showed every removal case behaving as specified.

## Misses
- Screen tests did not cover a scrolled list or window insets.
- The first device record dropped the disconnect check; the review of the record caught it.

## Plan deviations
- The documentation page for the new capability moved to the archive commit.
- Instrumented tests ran on a phone under an isolated id instead of an emulator.

## Skill / workflow compliance
- Direct execution with one whole-branch review; four review rounds, none open at critical or high.

## Surprises
- The local emulator (API 37, 16 KB pages) cannot run Espresso or the MockK agent.
- Lint crashed on a constructor default that read other constructor properties.
- Two runs shared the same phones and computer and had to take turns.

## Promote candidates
- An emulator image at the CI API level on the development host.
