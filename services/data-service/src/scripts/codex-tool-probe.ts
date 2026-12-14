import { probeCodexTools } from "../modules/chat/providers/codex-tool-probe";
// Prints the tools a Fortuna Codex thread really offers the model, one per line, and whether a
// Fortuna tool call still gets through. Runs offline against a local stand-in backend.
// Usage: CHAT_CODEX_BINARY=/path/to/codex npx tsx src/scripts/codex-tool-probe.ts [config-json]
probeCodexTools(undefined, undefined, JSON.parse(process.argv[2] || "{}")).then(
  ({ tools, called }) => {
    console.log(tools.join("\n"));
    console.log(`Fortuna tool call reached Fortuna: ${called}`);
  },
  (e) => {
    console.error(e.message);
    process.exitCode = 1;
  },
);
