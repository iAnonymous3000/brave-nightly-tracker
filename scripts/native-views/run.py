"""Offline component probes. These never count as upstream browser tests."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
FRAME = "browser/ui/views/frame/brave_browser_frame_view_win.cc"
WORKSPACE = "browser/workspaces/workspace_service.cc"
LEO = "browser/ai_chat/ai_chat_notification_handler.cc"
NOTIFIER = "browser/ai_chat/ai_chat_notification_helper"
URL = "components/ai_chat/core/common/ai_chat_urls.cc"
CONSTANTS = "components/constants/webui_url_constants.h"
PEEK = "browser/ui/peek/peek_controller_impl.cc"
PROBES = ("windows-frame-geometry", "workspace-switch-routing",
          "leo-notification-routing", "peek-tab-lifecycle")
LIMITATIONS = ("Isolated release methods and synthetic inputs only. No Windows rendering, "
               "session persistence, notification delivery, browser navigation, or real tab UI.")


def sources(root):
    data = {}
    for path, digest in json.loads((HERE / "pins.json").read_text()).items():
        raw = (root / path).read_bytes()
        if hashlib.sha256(raw).hexdigest() != digest:
            raise ValueError("Changed dependency: " + path)
        data[path] = raw.decode()
    return data


def section(text, start, end="\n}"):
    if text.count(start) != 1:
        raise ValueError("Ambiguous or missing release method: " + start)
    pos = text.index(start)
    return text[pos:text.index(end, pos) + len(end)]


def assemble(data):
    parts = ['#include "common.h"']

    def include(name, methods, nested=None):
        template = (HERE / (name + ".h")).read_text()
        if template.count("// RELEASE") != 1:
            raise ValueError("Invalid template")
        if nested is not None:
            if template.count("// NESTED") != 1:
                raise ValueError("Missing nested method placeholder")
            template = template.replace("// NESTED", nested)
        parts.append(template.replace("// RELEASE", "\n".join(methods)))

    frame = data[FRAME]
    include("frame", [section(frame, "constexpr int kFrameBorderOutlineThickness", ";")] + [
        section(frame, signature + "(") for signature in [
            "bool BraveBrowserFrameViewWin::ShouldCaptionButtonsBeDrawnOverToolbar",
            "bool BraveBrowserFrameViewWin::ShouldReserveTopBorderOutline",
            "int BraveBrowserFrameViewWin::GetTopInset",
            "void BraveBrowserFrameViewWin::LayoutCaptionButtons",
            "int BraveBrowserFrameViewWin::FrameTopBorderThickness",
            "int BraveBrowserFrameViewWin::GetFrameHeight"]])

    include("workspaces", [section(data[WORKSPACE], signature + "(") for signature in [
        "std::optional<base::Uuid> WorkspaceService::GetWorkspaceForWindow",
        "std::optional<SessionID> WorkspaceService::GetWindowForWorkspace",
        "void WorkspaceService::UnbindWindow",
        "bool WorkspaceService::IsWorkspaceOnScreenElsewhere",
        "void WorkspaceService::SwitchWindowToWorkspace",
        "void WorkspaceService::DoOpenWorkspaceWindow",
        "void WorkspaceService::BindWorkspaceToWindow",
        "void WorkspaceService::WillCloseAllTabs"]])

    include("leo", [
        section(data[CONSTANTS], "inline constexpr char kAIChatUIURL[]", ";"),
        section(data[NOTIFIER + ".h"], "inline constexpr std::string_view kAIChatNotificationIdPrefix", ";"),
        section(data[NOTIFIER + ".cc"], "std::string GetAIChatNotificationId("),
        section(data[URL], "GURL ConversationUrl("),
        section(data[LEO], "void AIChatNotificationHandler::OnClick(")])

    peek = data[PEEK]
    include("peek", [
        section(peek, "void PeekControllerImpl::Close()"),
        section(peek, "bool PeekControllerImpl::IsShowing()"),
        section(peek, "content::WebContents* PeekControllerImpl::GetWebContents()"),
        section(peek, "void PeekControllerImpl::OnTabStripModelChanged("),
        section(peek, "PeekControllerImpl::Peek* PeekControllerImpl::GetActivePeek()"),
        section(peek, "PeekControllerImpl::Peek* PeekControllerImpl::FindPeek(\n    const tabs::"),
        section(peek, "PeekControllerImpl::Peek* PeekControllerImpl::FindPeek(\n    const content::"),
        section(peek, "void PeekControllerImpl::UpdateVisibility()"),
        section(peek, "void PeekControllerImpl::ClosePeek(")],
        nested=section(peek, "void OnSourceTabWillDetach(", "\n  }"))
    parts.append("""
int main() {
  frame::check();
  workspaces::check();
  leo::check();
  peek::check();
}
""")
    return "\n".join(parts)


def run(root):
    code = assemble(sources(root))
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        (work / "checks.cc").write_text(code)
        env = {"PATH": "/usr/bin:/bin", "HOME": directory, "TMPDIR": directory, "LANG": "C"}
        subprocess.run(["/usr/bin/g++-13", "-std=c++23", "-I", str(HERE), "checks.cc", "-o", "checks"],
                       cwd=work, env=env, timeout=120, check=True)
        subprocess.run([str(work / "checks")], cwd=work, env=env, timeout=20, check=True)


if __name__ == "__main__":
    root, output = map(Path, sys.argv[1:])
    result = {"status": "failed", "results": [], "probes": [], "limitations": LIMITATIONS}
    try:
        run(root)
        result.update(status="passed", probes=PROBES)
    finally:
        (output / "views-results.json").write_text(json.dumps(result, indent=2) + "\n")
