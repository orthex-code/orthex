/**
 * Command line parser for the "YOU >" line (maxlength 2500 to match the landing composer; history on up/down).
 * - "/" slash commands: /HELP, /CLEAR, /MODEL, /MODE, /VIEW, /SESSIONS, /KEY, /LOGIN, /QUIT.
 * - One known word (or COLOR <NAME>): local terminal action, as in the original parser.
 * - Anything else is free text for the agent -> E.client.prompt(text).
 */
import type { PermissionMode, ProviderId, View } from "@orthex/core";
import { PALETTES } from "./config";
import { AGENT_COPY, BRAND, HOLDER_ACCESS, SLASH_HELP, VIEW_IDS } from "./content";
import { commitColor, openColorPicker, openStory, replayIntro, setRaster, setView, startScan, toggleSound } from "./actions";
import { openDialog } from "./dialogs";
import type { Engine } from "./engine";
import { keyEntryOpen, openSessions, openSetup, startLogin, submitKey } from "../screens/agent-dialogs";

type Handler = (E: Engine, arg?: string) => void;

const PROVIDERS: ProviderId[] = ["anthropic", "openai", "google", "openrouter", "ollama"];
const MODES: PermissionMode[] = ["ask", "auto-edit", "full"];

const WORDS: [string[], Handler][] = [
  [["READ", "1", "01"], (E) => setView(E, "read")],
  [["CODE", "2", "02"], (E) => setView(E, "code")],
  [["REVIEW", "3", "03"], (E) => setView(E, "review")],
  [["CASES", "EXAMPLES"], (E) => openDialog(E, "list")],
  [["SAVED"], (E) => openDialog(E, "saved")],
  [["ABOUT", "ORTHEX", "OVERVIEW"], (E) => openDialog(E, "overview")],
  [["HELP", "?"], (E) => openDialog(E, "help")],
  [["ACCESS", "HOLDER", "HOLD", "4", "04"], (E) => openDialog(E, "free", HOLDER_ACCESS)],
  [["CONFIG", "DISPLAY", "5", "05"], (E) => openDialog(E, "config")],
  [["SOUND", "MUTE"], (E) => void toggleSound(E)],
  [
    ["COLOR"],
    (E, arg) => {
      if (arg && PALETTES.some((p) => p.id === arg.toLowerCase())) commitColor(E, arg.toLowerCase());
      else if (arg) E.log(`Colors: ${PALETTES.map((p) => p.label).join(", ")}.`);
      else openColorPicker(E);
    },
  ],
  [["STORY", "USP"], (E) => openStory(E)],
  [["INTRO", "BOOT"], (E) => replayIntro(E)],
  [["SWEEP"], (E) => startScan(E)],
  [
    ["RESET"],
    (E) => {
      E.term.world.reset();
      E.log("View returned to its original projection.");
    },
  ],
  [["ASCII"], (E) => setRaster(E, false)],
  [["MOSAIC"], (E) => setRaster(E, true)],
];

function runSlash(E: Engine, word: string, args: string[]) {
  const [a1, a2] = args;
  switch (word) {
    case "/HELP":
      openDialog(E, "response", SLASH_HELP);
      E.log("Slash commands: /HELP, /CLEAR, /MODEL, /MODE, /VIEW, /SESSIONS, /KEY, /LOGIN, /QUIT.");
      return;
    case "/CLEAR":
      E.client.clear();
      E.log(BRAND.defaultLog);
      return;
    case "/MODEL": {
      const provider = a1?.toLowerCase() as ProviderId | undefined;
      if (!provider || !a2 || !PROVIDERS.includes(provider)) {
        const s = E.client.state();
        E.log(`${s ? `Model: ${s.provider}/${s.model}. ` : ""}Usage: /MODEL <${PROVIDERS.join("|")}> <MODEL>.`);
        return;
      }
      E.client.set({ provider, model: a2 });
      E.log(`Model set to ${provider}/${a2}.`);
      return;
    }
    case "/MODE": {
      const mode = a1?.toLowerCase() as PermissionMode | undefined;
      if (!mode || !MODES.includes(mode)) {
        E.log(`Usage: /MODE <${MODES.join("|")}>.`);
        return;
      }
      E.client.set({ mode });
      E.log(mode === "full" ? AGENT_COPY.fullMode : `Permission mode: ${mode}.`);
      return;
    }
    case "/VIEW": {
      const view = a1?.toLowerCase() as View | undefined;
      if (!view || !VIEW_IDS.includes(view)) {
        E.log(`Usage: /VIEW <${VIEW_IDS.join("|")}>.`);
        return;
      }
      setView(E, view);
      return;
    }
    case "/SESSIONS":
      openSessions(E);
      return;
    case "/KEY":
      // The setup dialog again (local app only; the web preview never takes a key).
      if (E.client.acceptsKeys === true) openSetup(E);
      else E.log(AGENT_COPY.setup.unavailable);
      return;
    case "/LOGIN":
      startLogin(E);
      return;
    case "/QUIT":
      E.log("Close this tab; stop orthex with Ctrl+C in the terminal.");
      return;
    default:
      E.log(`Unknown command: ${word.slice(0, 18)}. Type /HELP.`);
  }
}

export function runCommand(E: Engine, raw: string) {
  // While the setup dialog is open the command line takes the API key: straight to client.setKey, never
  // echoed, kept in the history or logged.
  if (keyEntryOpen(E)) {
    submitKey(E, raw);
    return;
  }
  // "/" pressed while the line already has focus types a literal slash: collapse "//CLEAR" to "/CLEAR".
  const text = raw.trim().replace(/^\/{2,}/, "/");
  if (!text) return;
  const s = E.state;
  s.commandHistory.push(text);
  s.historyIndex = s.commandHistory.length;
  E.dom.input.value = "";
  const tokens = text.split(/\s+/);
  const word = tokens[0].toUpperCase();
  const arg = tokens[1];
  if (word.startsWith("/")) runSlash(E, word, tokens.slice(1));
  else {
    const entry = WORDS.find(([words]) => words.includes(word));
    const fits = entry && (tokens.length === 1 || (word === "COLOR" && tokens.length === 2));
    if (entry && fits) entry[1](E, arg);
    // While a turn runs the core refuses a new prompt and says so (an error event in the transcript).
    else E.client.prompt(text);
  }
  E.audio.tick();
}
