# Android component probes

Run `bash scripts/native-android/run.sh` on the hosted Linux runner after JVM preparation. It rechecks dependencies against the reviewed JVM hashes, copies only locked archives to a separate directory, and uses the same unprivileged network and mount isolation as the upstream unit tests. The JVM results and downloaded JARs remain untouched.

Preparation fetches only the reviewed production paths at the release SHA in the validated native plan. A changed input withholds the affected code and fails the component receipt so the other suites can be reconciled independently. Changed production code requires review before updating pins. The collector requires complete passing JUnit events for both probes. A probe never supplies a pass for a named upstream method.

## Toolbar policy

The generated fixture contains the release policy check, selected shortcut reset, policy setters and complete preference binding method. Both the original Java files and the generated compile input are hash checked. A synthetic policy, profile, form factor and selection feed the release code. The fixture records requested setting writes and observes real Android radio button visibility. IDs and variant numbers are fixture labels. The checks cover phone and tablet defaults, a selected alternative, policy on and off, and a fresh row after re-enabling. They do not exercise actual policy delivery, preference persistence, settings fragment inflation or Chromium bytecode rewriting.

## Side panel sizing

The complete release fitter and bounds wrapper operate on an attached Android view at 2× density. The anchor supplies a synthetic visible frame, the content view supplies a fixed top position, and a recording JNI adapter captures requests. Checks cover ordinary popups, maximum size, fractional pixel conversion, a smaller frame, restoration, repeated layout, destroyed contents and listener cleanup after detach. A physical keyboard, renderer and actual extension remain outside this check.

Run offline harness tests with `python3 -B -m unittest discover -s scripts/native-android`.
