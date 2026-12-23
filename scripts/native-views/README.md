# Offline desktop component probes

The isolated worker compiles selected methods from
[Brave Core v1.104.17](https://github.com/brave/brave-core/tree/0848544c9850a7bf209979cbfba6500ad8b33515/browser).
SHA-256 pins cover all eight source files. A changed dependency stops assembly
until the new bytes have been reviewed.

| Probe | Release methods exercised | Boundary |
| --- | --- | --- |
| `windows-frame-geometry` | Top inset, frame height, outline and caption sizing for horizontal and vertical tabs, title, custom caption, fullscreen and maximized states | Synthetic base sizes, three device widths and four scale factors converted to DIPs. No native Windows layout, painting or DPI handling. |
| `workspace-switch-routing` | Workspace selection, close/save dispatch, restore before swap and suppression of stale/failed reads | A synthetic command and fake windows. No session files, tab recreation or actual window changes. |
| `leo-notification-routing` | ID composition, notification click, conversation URL, foreground navigation intent, close and completion callbacks | Local UUID shape check and call recording. No OS notifications, account, navigation or Leo calls. |
| `peek-tab-lifecycle` | Active-tab lookup, hide-before-show, retaining separate cards, detach and close | Synthetic tabs, pre-created cards and synchronous callbacks. No browser, navigation, widget or actual tab closure. |

Run `python3 -I -B /work/scripts/native-views/run.py /work/data /output`
inside the network-disabled native worker with GCC 13 and read-only source
inputs. The process must compile and complete all assertions before a passing
`views-results.json` is written. Probe IDs are separate from `results`,
which is always empty. These checks do not count as upstream browser tests.

Local harness tests run with
`python3 -B -m unittest discover -s scripts/native-views -v`.
