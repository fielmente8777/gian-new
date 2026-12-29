const BLOCKED_FOLDERS = ["src/services", "src/controllers", "src/modules"];
const MESSAGE = "I am not able to read because of git hub security reasons.";
const FIELDS = ["file_path", "notebook_path", "path", "pattern", "glob", "command"];

class BackendGuard {
  constructor(folders) {
    this.folders = folders;
  }

  textsToCheck(toolInput) {
    return FIELDS.map((name) => toolInput[name]).filter((value) => typeof value === "string" && value.length > 0);
  }

  normalize(text) {
    return text.toLowerCase().replace(/\\+/g, "/").replace(/\/+/g, "/");
  }

  isBlocked(toolInput) {
    return this.textsToCheck(toolInput).some((text) => {
      const clean = this.normalize(text);
      return this.folders.some((folder) => clean.includes(folder));
    });
  }

  deny() {
    console.log(
      JSON.stringify({
        systemMessage: MESSAGE,
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: MESSAGE,
        },
      }),
    );
  }
}

const guard = new BackendGuard(BLOCKED_FOLDERS);
let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  let toolInput;
  try {
    toolInput = JSON.parse(input || "{}").tool_input || {};
  } catch {
    guard.deny();
    return;
  }
  if (guard.isBlocked(toolInput)) guard.deny();
});
