"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { BrowserAgent } from "@orthex/core/browser";
import { BrowserClient, DemoClient, readFolder } from "@orthex/ui";
import { Engine, dropPromptParam } from "@orthex/ui/engine";

const LivePanel = dynamic(() => import("./live-panel"), { ssr: false });

/* ============================================
   ORTHEX TERMINAL (/terminal), web preview
   One canvas: everything visible is drawn by the character-grid engine in packages/ui/src/engine.
   The DOM below is the hidden accessibility mirror + the real input behind the "YOU >" line.
   The agent is the offline DemoClient (every prompt gets a reply labelled DEMO) until a holder presses
   GO LIVE and signs in with their wallet: then the engine is rebuilt on a BrowserClient, the real agent loop running
   in this tab on in-memory files with their own key (@orthex/core/browser; live-session.ts, live-panel.tsx).
   ============================================ */

/**
 * Same cap as the landing composer (maxlength 2500), so a handed-over prompt is never truncated. The "YOU >"
 * row keeps its original fixed width and scrolls horizontally to keep the caret (the tail) in view.
 */
const PROMPT_MAX_LENGTH = 2500;

/** Landing hand-off prompt captured from ?q= but not sent yet (survives the Strict Mode remount). */
let heldPrompt: { text: string; at: number } | null = null;
const HELD_PROMPT_TTL_MS = 10_000;

const hidden = "absolute w-px h-px p-0 -m-px overflow-hidden [clip:rect(0,0,0,0)] whitespace-nowrap border-0";

export default function TerminalPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const copyRef = useRef<HTMLDivElement>(null);
  const fallbackRef = useRef<HTMLDivElement>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  /** The wallet pass (JWT) once a holder went live; memory only. */
  const [live, setLive] = useState<{ jwt: string } | null>(null);
  const clientRef = useRef<BrowserClient | null>(null);
  const [changes, setChanges] = useState(0);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (live) {
      const client = new BrowserClient(new BrowserAgent({ pass: live.jwt }));
      clientRef.current = client;
      const unsub = client.onEvent((e) => {
        if (e.type === "tool_end" || e.type === "done") setChanges(client.changed().length);
      });
      const engine = new Engine(
        {
          canvas: canvasRef.current!,
          input: inputRef.current!,
          controls: controlsRef.current!,
          status: statusRef.current!,
          copy: copyRef.current!,
          fallback: fallbackRef.current!,
        },
        { client, skipIntro: true },
      );
      void engine.boot();
      return () => {
        unsub();
        engine.dispose();
        clientRef.current = null;
      };
    }
    // Prompt handed over by the landing composer (/terminal?q=...). It is captured into module memory and dropped
    // from the URL straight away, so a reload during the intro or the 650 ms preview never resends it. The
    // memory covers dev Strict Mode, which mounts this effect twice: the second run finds no q in the URL and
    // takes the held prompt instead. The removal waits one task so Next's history patch (installed by the
    // router's own effect, which runs after this one) is in place and the router's URL is updated too.
    const fromUrl = new URLSearchParams(location.search).get("q");
    if (fromUrl !== null) heldPrompt = { text: fromUrl, at: Date.now() };
    else if (heldPrompt && Date.now() - heldPrompt.at > HELD_PROMPT_TTL_MS) heldPrompt = null;
    const initialPrompt = heldPrompt?.text;
    if (fromUrl !== null) window.setTimeout(dropPromptParam, 0);
    const onInitialPromptSent = () => {
      heldPrompt = null;
      // The command may itself rewrite the URL (a view word sets #review): clean up after it, whatever it was.
      window.setTimeout(dropPromptParam, 0);
    };
    const engine = new Engine(
      {
        canvas: canvasRef.current!,
        input: inputRef.current!,
        controls: controlsRef.current!,
        status: statusRef.current!,
        copy: copyRef.current!,
        fallback: fallbackRef.current!,
      },
      { client: new DemoClient(), initialPrompt, onInitialPromptSent },
    );
    const w = window as unknown as { __orthex?: unknown };
    w.__orthex = engine.debugApi();
    void engine.boot();
    return () => {
      engine.dispose();
      delete w.__orthex;
    };
  }, [live]);

  /** Ending a live session reloads the page: the key, the pass and the files go with the tab's memory. */
  function endLive() {
    location.reload();
  }

  async function openFolder(e: ChangeEvent<HTMLInputElement>) {
    const list = e.target.files;
    const client = clientRef.current;
    if (!list?.length || !client) return;
    const input = e.target;
    setNote("READING FOLDER...");
    let r: Awaited<ReturnType<typeof readFolder>>;
    try {
      r = await readFolder(list);
    } catch {
      return setNote("COULD NOT READ THAT FOLDER. TRY AGAIN.");
    } finally {
      // Reset so picking the same folder again fires onChange.
      input.value = "";
    }
    const count = Object.keys(r.files).length;
    if (!count) return setNote("NO TEXT FILES FOUND IN THAT FOLDER");
    try {
      client.loadFiles(r.files);
    } catch (err) {
      return setNote(err instanceof Error ? err.message.toUpperCase() : "COULD NOT OPEN THE FOLDER");
    }
    setChanges(0);
    setNote(`OPENED ${r.name || "FOLDER"}: ${count} FILES${r.skipped ? `, ${r.skipped} SKIPPED` : ""}${r.truncated ? " (2 MB CAP)" : ""}`);
  }

  function downloadChanges() {
    const patch = clientRef.current?.patch() ?? "";
    if (!patch) return setNote("NO CHANGES YET");
    const url = URL.createObjectURL(new Blob([patch], { type: "text/x-diff" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "orthex-changes.patch";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="fixed inset-0 grid place-items-center overflow-hidden bg-[#1f1e1d] font-['Terminal',monospace] text-[#d97757] [color-scheme:dark]">
      {/* ============================================
          SCREEN HOLDER + CANVAS
          ============================================ */}
      {/* Keyed: Engine.dispose() forces the WebGL context lost, so going live needs a fresh canvas (and mirror). */}
      <main
        key={live ? "live" : "demo"}
        aria-label="ORTHEX: interactive coding agent terminal (web preview)"
        className="relative isolate mx-auto my-[10px] grid place-items-center bg-[#1f1e1d] max-[650px]:my-[4px]"
      >
        <canvas
          ref={canvasRef}
          tabIndex={0}
          data-engine="three.js r170"
          aria-label="ORTHEX: character terminal. Arrow keys select controls; Enter opens them. Keys 1, 2 and 3 switch between the read, code and review views. C chooses a color. U opens the current story. Slash focuses the command line. Shift with arrow keys rotates the 3D image. Press question mark for all shortcuts. Enter or Escape skips the introduction."
          className="block touch-none rounded-none border-0 bg-[#1f1e1d] shadow-none outline-none focus:outline-none focus-visible:outline-none"
        />

        {/* ============================================
            ACCESSIBILITY MIRROR (visually hidden)
            ============================================ */}
        <div ref={copyRef} className={hidden} role="document" aria-label="Current terminal content" />
        <div ref={controlsRef} className={hidden} aria-label="Terminal controls" />
        <div ref={statusRef} className={hidden} role="status" aria-live="polite" />
        <label htmlFor="terminal-input" className={hidden}>
          ORTHEX: ask the agent or enter a command
        </label>
        <input
          ref={inputRef}
          id="terminal-input"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={PROMPT_MAX_LENGTH}
          aria-label="Terminal command. Press Enter to send."
          className="pointer-events-none absolute bottom-[11%] left-[18%] h-px w-px border-0 bg-transparent text-[16px] text-transparent opacity-0"
        />

        {/* ============================================
            WEBGL FALLBACK
            ============================================ */}
        <div
          ref={fallbackRef}
          hidden
          className="absolute inset-[10%] place-content-center bg-[#1f1e1d] text-center text-[22px] leading-[1.5] [&:not([hidden])]:grid"
        >
          <p>THE VISUAL LINK IS UNAVAILABLE.</p>
          <p>Enable WebGL, then reconnect to ORTHEX.</p>
          <button
            type="button"
            onClick={() => location.reload()}
            className="cursor-pointer border-0 bg-[#d97757] p-[12px] font-[inherit] text-black"
          >
            RECONNECT ↵
          </button>
          <Link href="/" className="mt-[16px] text-[#d97757]">
            ORTHEX HOME ↗
          </Link>
        </div>
      </main>
      {/* ============================================
          LIVE DEMO BAR (holders) + GO LIVE DIALOG
          ============================================ */}
      <div className="fixed top-[8px] right-[8px] z-20 flex max-w-[calc(100vw-16px)] flex-wrap items-center justify-end gap-x-[10px] gap-y-[2px] bg-[#1f1e1d]/85 px-[10px] py-[4px] text-[16px]">
        {live ? (
          <>
            <span>LIVE · IN YOUR BROWSER</span>
            <label className="cursor-pointer underline">
              OPEN FOLDER
              <input
                type="file"
                className="sr-only"
                onChange={openFolder}
                {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
              />
            </label>
            <button type="button" onClick={downloadChanges} className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-[#d97757] underline">
              DOWNLOAD CHANGES{changes ? ` (${changes})` : ""}
            </button>
            <button type="button" onClick={endLive} className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-[#d97757] underline">
              END
            </button>
            {note && (
              <span role="status" className="basis-full text-right text-[13px] opacity-80">
                {note}
              </span>
            )}
          </>
        ) : (
          <>
            <span className="opacity-70">DEMO</span>
            <button
              type="button"
              onClick={() => setPanelOpen(true)}
              className="cursor-pointer border-0 bg-[#d97757] px-[8px] py-[2px] font-[inherit] text-black"
            >
              GO LIVE (HOLDERS)
            </button>
          </>
        )}
      </div>
      {panelOpen && !live && (
        <LivePanel
          onClose={() => setPanelOpen(false)}
          onLive={(jwt) => {
            setPanelOpen(false);
            setLive({ jwt });
          }}
        />
      )}
      <noscript>
        <div className="fixed inset-0 grid place-content-center bg-[#1f1e1d] p-[24px] text-center text-[24px]">
          This ORTHEX terminal needs JavaScript.
        </div>
      </noscript>
    </div>
  );
}
