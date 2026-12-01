"use client";
// Orthex landing in the Orthex look. Copy comes from lib/landing/content.ts; demo figures stay labelled DEMO.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ACCESS_FOOTNOTE,
  ACCESS_TIERS,
  AGENT_ANSWERS,
  BRAND,
  CAPABILITIES,
  CASE_TABS,
  HERO,
  PLACEHOLDERS,
  USAGE,
  WORKS_WITH,
} from "@/lib/landing/content";
import { SitePage } from "./chrome";
import { DotMap } from "./space";
import { CaChip, GitHubLink, XLink, useSite } from "./token";
import { Icon } from "./ui";

function Tag({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return <span className="tag reveal">{icon}{children}</span>;
}

// ------------------------------------------------------------------ prompt box

/** Ask box: the placeholder types out real prompts; Enter or the search icon opens the web demo with it. */
function PromptBox({ light = false }: { light?: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [ph, setPh] = useState("");
  useEffect(() => {
    let i = 0, j = 0, del = false, t: ReturnType<typeof setTimeout>;
    const step = () => {
      const word = PLACEHOLDERS[i % PLACEHOLDERS.length]!;
      if (!del) {
        j++;
        setPh(word.slice(0, j));
        if (j >= word.length) {
          del = true;
          t = setTimeout(step, 1800);
          return;
        }
      } else {
        j -= 2;
        setPh(word.slice(0, Math.max(0, j)));
        if (j <= 0) {
          del = false;
          i++;
        }
      }
      t = setTimeout(step, del ? 18 : 45);
    };
    t = setTimeout(step, 900);
    return () => clearTimeout(t);
  }, []);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const q = value.trim();
    router.push(q ? `${BRAND.terminalHref}?q=${encodeURIComponent(q)}` : BRAND.terminalHref);
  };
  return (
    <form className={`cmd ${light ? "light" : ""}`} onSubmit={submit}>
      <span className="dot" />
      <input value={value} onChange={(e) => setValue(e.target.value)} placeholder={ph} aria-label={HERO.inputLabel} maxLength={2000} />
      <button type="submit" className="cmd-go" aria-label="Ask in the web demo" title="Ask in the web demo">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      </button>
    </form>
  );
}

// ------------------------------------------------------------------ hero

const NAMES: Record<string, string> = { OPENAI: "OpenAI", OPENROUTER: "OpenRouter", "ANY MCP HOST": "Any MCP host" };
const nameOf = (s: string) => NAMES[s] ?? s.toLowerCase().replace(/(^|\s)\w/g, (c) => c.toUpperCase());

function Hero() {
  const row = [...WORKS_WITH, ...WORKS_WITH, ...WORKS_WITH, ...WORKS_WITH];
  return (
    <section className="hero">
      <div className="hero-map"><DotMap /></div>
      <div className="hero-shade" />
      <div className="container hero-in">
        <div className="hero-main">
          <div className="hero-copy">
            <h1 className="display rise">{HERO.lines[0]}<br />{HERO.lines[1]}</h1>
            <p className="rise" style={{ animationDelay: ".08s" }}>{HERO.body}</p>
            <div className="rise" style={{ animationDelay: ".24s" }}><PromptBox /></div>
            <div className="hero-meta rise" style={{ animationDelay: ".3s" }}>
              <CaChip dark />
              <XLink soon />
              <GitHubLink />
            </div>
          </div>
        </div>
        <div className="hero-logos">
          <span>Model providers and MCP hosts Orthex works with, on your own key</span>
          <div className="marquee" style={{ ["--speed" as string]: "55s" }}>
            <div className="track">
              {row.map((s, i) => (
                <span className="item" key={`${s}-${i}`}><span className="wk">{s.slice(0, 1)}</span>{nameOf(s)}</span>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="glow-tri" />
    </section>
  );
}

// ------------------------------------------------------------------ how it works (2x2 illustrated cards)

const line = (d: string) => <path d={d} stroke="rgba(201, 100, 66, .35)" strokeWidth="1.2" strokeDasharray="4 5" fill="none" />;

function ArtViews() {
  return (
    <div className="art">
      <div className="row floaty" style={{ gap: 12, position: "relative" }}>
        {[["READ", "looks only", Icon.eye], ["CODE", "edits and runs", Icon.terminal], ["REVIEW", "reads your diff", Icon.list]].map(([k, v, ic], i) => (
          <span key={String(k)} className={`ui-chip ${i === 1 ? "blue" : ""}`} style={{ position: "relative", display: "grid", justifyItems: "center", gap: 6, padding: "18px 20px", minWidth: 104 }}>
            <span className="d">{ic}</span>
            <span style={{ fontFamily: "var(--mono)", fontSize: 15, letterSpacing: ".08em" }}>{k}</span>
            <small>{v}</small>
          </span>
        ))}
      </div>
      <span className="ui-chip floaty" style={{ left: "9%", top: "14%", ["--fd" as string]: ".7s" }}><span className="d">{Icon.terminal}</span>/view code</span>
      <span className="ui-chip floaty" style={{ right: "9%", bottom: "14%", ["--fd" as string]: "1.5s" }}><span className="d">{Icon.check}</span>The session carries on</span>
    </div>
  );
}

function ArtPermission() {
  return (
    <div className="art">
      <div className="ui-chip floaty" style={{ position: "relative", display: "grid", gap: 10, width: 320, padding: 16 }}>
        <div className="row between" style={{ fontSize: 13 }}><span>Edit src/date.ts</span><span className="mono" style={{ fontSize: 12 }}>+3 −1</span></div>
        <pre className="code" style={{ margin: 0, fontSize: 11.5, padding: "10px 12px" }}>{`- return y % 4 === 0;\n+ return (y % 4 === 0 && y % 100 !== 0)\n+   || y % 400 === 0;`}</pre>
        <div className="row" style={{ gap: 8 }}>
          <span className="btn sm" style={{ height: 30 }}>Y · apply</span>
          <span className="btn sm ghost" style={{ height: 30 }}>N · skip</span>
        </div>
      </div>
      <span className="ui-chip blue floaty" style={{ left: "8%", top: "12%", ["--fd" as string]: ".8s" }}><span className="d">{Icon.shield}</span>mode: ask</span>
      <span className="ui-chip floaty" style={{ right: "8%", bottom: "12%", ["--fd" as string]: "1.6s" }}><span className="d">{Icon.help}</span>auto-edit · full</span>
    </div>
  );
}

function ArtKeys() {
  return (
    <div className="art">
      <svg width="100%" height="100%" viewBox="0 0 520 300" preserveAspectRatio="none" style={{ position: "absolute", inset: 0 }}>
        {line("M260 150 C200 150 170 90 120 82")}
        {line("M260 150 C320 150 350 88 400 80")}
        {line("M260 150 C210 160 180 220 130 226")}
        {line("M260 150 C320 160 350 222 392 228")}
      </svg>
      <span className="ui-chip blue floaty" style={{ left: "50%", top: "50%", transform: "translate(-50%,-50%)", padding: "14px 16px" }}>
        <span className="d">{Icon.key}</span>
        <span>Your key, on your machine<small>Orthex never holds it</small></span>
      </span>
      <span className="ui-chip floaty" style={{ left: "9%", top: "18%", ["--fd" as string]: ".6s" }}><span className="d">{Icon.cpu}</span>Anthropic</span>
      <span className="ui-chip floaty" style={{ right: "9%", top: "17%", ["--fd" as string]: "1.2s" }}><span className="d">{Icon.cpu}</span>OpenAI · Google</span>
      <span className="ui-chip floaty" style={{ left: "11%", bottom: "15%", ["--fd" as string]: "1.8s" }}><span className="d">{Icon.cpu}</span>OpenRouter</span>
      <span className="ui-chip floaty" style={{ right: "10%", bottom: "14%", ["--fd" as string]: "2.4s" }}><span className="d">{Icon.monitor}</span>Ollama · no key</span>
    </div>
  );
}

function ArtMcp() {
  const rows: [string, string][] = [["reply", "Fixed the leap-year check"], ["files changed", "src/date.ts"], ["commands run", "npm test"], ["mode", "auto-edit (cap)"]];
  return (
    <div className="art">
      <div className="ui-chip floaty" style={{ position: "relative", display: "grid", gap: 2, width: 330, padding: "10px 14px", marginTop: 44 }}>
        <div className="row between" style={{ padding: "6px 0 8px", fontSize: 13 }}><b className="blue mono" style={{ fontSize: 13 }}>orthex_task</b><span className="faint" style={{ fontSize: 12 }}>from Claude Code</span></div>
        {rows.map(([k, v]) => (
          <div key={k} className="row between" style={{ padding: "8px 0", borderTop: "1px solid #e6e4dc", fontSize: 13 }}>
            <span style={{ color: "var(--faint)" }}>{k}</span>
            <span className="mono" style={{ fontSize: 12.5 }}>{v}</span>
          </div>
        ))}
      </div>
      <span className="ui-chip floaty" style={{ right: "6%", top: "7%", ["--fd" as string]: "1s" }}><span className="d">{Icon.plug}</span>Claude Code · Cursor · Claude Desktop</span>
    </div>
  );
}

function How() {
  const cards: { t: string; d: string; art: ReactNode }[] = [
    { t: "Three views, one screen", d: "READ only looks, CODE edits and runs commands, REVIEW reads your diff. Switch with /view and the session carries on.", art: <ArtViews /> },
    { t: "Every edit asks first", d: "In ask mode Orthex shows the diff or the command and waits for Y or N. auto-edit and full ask less; you pick the mode.", art: <ArtPermission /> },
    { t: "Bring your own key", d: "Anthropic, OpenAI, Google, OpenRouter or a local Ollama model. Your key stays on your machine and the bill goes to your own provider account.", art: <ArtKeys /> },
    { t: "Hand off over MCP", d: "Claude Code, Cursor or Claude Desktop pass a task to orthex_task and get back the reply, the files changed and the commands run.", art: <ArtMcp /> },
  ];
  return (
    <section id="how" className="section">
      <div className="container">
        <div className="section-head">
          <Tag icon={Icon.terminal}>How it works</Tag>
          <h2 className="h2 reveal">A coding agent that<br />asks before it acts</h2>
        </div>
        <div className="duo">
          {cards.map((c, i) => (
            <div key={c.t} className="frame reveal" style={{ ["--d" as string]: `${(i % 2) * 0.08}s` }}>
              <div className="ill-card">
                {c.art}
                <div className="txt">
                  <h3 className="h3">{c.t}</h3>
                  <p>{c.d}</p>
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="row reveal" style={{ justifyContent: "center", marginTop: 56 }}>
          <Link className="btn" href={BRAND.terminalHref}>Open app <span className="arr">→</span></Link>
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ capabilities (dark plate over a 3D scene)

const CAP_ICON: Record<(typeof CAPABILITIES)[number]["icon"], ReactNode> = {
  providers: Icon.cpu,
  sessions: Icon.list,
  views: Icon.eye,
  permission: Icon.shield,
  keys: Icon.key,
  holder: Icon.wallet,
};

function Capabilities() {
  return (
    <section className="section">
      <div className="container wide">
        <div className="plate night dark" style={{ padding: "14px 14px 60px" }}>
          <div className="why-top">
            <div className="stage-wrap"><DotMap seed={21} /></div>
            <Tag icon={Icon.bolt}>What it does</Tag>
            <h2 className="h2 reveal" style={{ marginTop: 20 }}>What it does.<br />All of it.</h2>
          </div>
          <div className="plates4 plates6">
            {CAPABILITIES.map((p, i) => (
              <div key={p.title} className="bplate reveal" style={{ ["--d" as string]: `${(i % 3) * 0.07}s` }}>
                <span className="ico">{CAP_ICON[p.icon]}</span>
                <h3>{p.title}</h3>
                <p>{p.body}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ numbers (tiles)

function Numbers() {
  const site = useSite();
  const tiles: { v: ReactNode; k: string; icon: ReactNode }[] = [
    { v: "5", k: "Model providers, on your own key", icon: Icon.cpu },
    { v: "3", k: "Views: READ, CODE, REVIEW", icon: Icon.eye },
    { v: "3", k: "Permission modes: ask, auto-edit, full", icon: Icon.shield },
    { v: <>0<small>gas</small></>, k: "Holder login is one signature", icon: Icon.key },
    { v: site?.minHold.replace(` of ${BRAND.ticker}`, "") ?? "$10", k: `Of ${BRAND.ticker} unlocks CLI, desktop and MCP`, icon: Icon.wallet },
    { v: "$0", k: "To us: your provider bills you directly", icon: Icon.stake },
    { v: "auto-edit", k: "Highest mode an MCP task can run in", icon: Icon.plug },
    { v: "Free", k: "Web demo in your browser", icon: Icon.terminal },
  ];
  return (
    <section id="token" className="section">
      <div className="container">
        <div className="section-head">
          <Tag icon={Icon.key}>{USAGE.title[0]}</Tag>
          <h2 className="h2 reveal">{USAGE.title[1]}</h2>
          <p className="lead reveal">{USAGE.body}</p>
        </div>
        <div className="tiles8">
          {tiles.map((t, i) => (
            <div key={t.k} className="ftile reveal" style={{ ["--d" as string]: `${(i % 4) * 0.06}s` }}>
              <span className="badge-ic">{t.icon}</span>
              <div>
                <div className="v">{t.v}</div>
                <div className="k" style={{ marginTop: 10 }}>{t.k}</div>
              </div>
            </div>
          ))}
        </div>
        <div className="escrow-line reveal">
          <span>{BRAND.ticker} on Robinhood Chain{site ? ` · chain ${site.chainId}` : ""}</span>
          <CaChip />
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ use cases (dark plate, tabbed cards)

function Cases() {
  const [tab, setTab] = useState(0);
  const cards = CASE_TABS[tab]!.cards;
  const spanOf = (k: number) => (cards.length === 3 ? (k === 2 ? "s6" : "s3") : k % 4 < 2 ? "s3" : "s3");
  return (
    <section id="cases" className="section">
      <div className="container wide">
        <div className="plate dark">
          <div className="section-head">
            <Tag icon={Icon.dir}>Use cases</Tag>
            <h2 className="h2 reveal">What people do<br />with Orthex</h2>
          </div>
          <div className="row wrap reveal" style={{ gap: 8, marginBottom: 24, justifyContent: "center" }}>
            {CASE_TABS.map((t, i) => (
              <button key={t.label} className={`chip ${tab === i ? "on" : ""}`} onClick={() => setTab(i)}>{t.label} · {t.cards.length}</button>
            ))}
          </div>
          <div className="svc-grid">
            {cards.map((c, i) => (
              <article key={c.title} className={`svc ${spanOf(i)}`}>
                <span className="cat">{CASE_TABS[tab]!.label}</span>
                <div className="ttl">
                  <span className="svc-ico case-ico">{Icon.terminal}</span>
                  <h3>{c.title}</h3>
                </div>
                <p>{c.body}</p>
                <div className="meta">
                  {c.scene.from.map((f) => <span key={f}>{f}</span>)}
                  <span>→ {c.scene.to}</span>
                </div>
              </article>
            ))}
          </div>
          <div className="row wrap reveal" style={{ justifyContent: "center", marginTop: 40, gap: 16 }}>
            <Link className="btn" href={BRAND.terminalHref}>Try a prompt <span className="arr">→</span></Link>
            <Link className="btn ghost" href={BRAND.installHref}>Install Orthex</Link>
          </div>
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ the steps (list + slider)

const STEPS: { k: string; t: string; d: string; list: string[] }[] = [
  { k: "Try", t: "Try it in the browser", d: "The web demo runs the orange terminal with DEMO replies, free and with nothing to install.", list: ["No wallet, no key", "Same views and modes", "Hand a prompt over from this page"] },
  { k: "Install", t: "Install the CLI", d: "npm install -g orthex-code, then run orthex in your project folder. The desktop app and the MCP server come with it.", list: ["Node.js 20.19 or newer", "Windows desktop installer", "orthex mcp for other agents"] },
  { k: "Key", t: "Add your model key", d: "The first run asks for it, or set it with orthex config set-key. It is stored on your machine and never sent to the site.", list: ["Anthropic, OpenAI, Google", "OpenRouter or local Ollama", "Billed by your own provider"] },
  { k: "Login", t: "Log in as a holder", d: `orthex login opens the site; your wallet signs one message. Holding ${BRAND.minHold} unlocks the CLI, the desktop app and MCP.`, list: ["One signature, no gas", "No approval, no deposit", "Valued at the DEX price"] },
  { k: "Ask", t: "Ask in plain words", d: "Pick a view, describe the task, and Orthex reads the files it needs. Every file it opened and every command it ran is listed.", list: ["READ, CODE or REVIEW", "Sessions saved under ~/.orthex", "/sessions to come back"] },
  { k: "Approve", t: "Say yes to each change", d: "In ask mode every edit shows its diff and every command waits for Y or N. Nothing changes until you agree.", list: ["Diff before every edit", "Commands always shown first", "auto-edit and full when you want"] },
];

function Steps() {
  const [i, setI] = useState(0);
  const [step, setStep] = useState(620);
  const first = useRef<HTMLDivElement>(null);
  const swipe = useRef<number | null>(null);
  const swiped = useRef(false);
  useLayoutEffect(() => {
    const m = () => setStep((first.current?.offsetWidth ?? 600) + 20);
    m();
    addEventListener("resize", m);
    return () => removeEventListener("resize", m);
  }, []);
  const n = STEPS.length;
  const chev = <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3 8h9M8.5 4l4 4-4 4" /></svg>;
  return (
    <section id="steps" className="section">
      <div className="container">
        <div className="ind">
          <div className="ind-list reveal">
            <div className="eyebrow">From install to yes</div>
            {STEPS.map((c, k) => (
              <button key={c.k} className={k === i ? "on" : ""} onClick={() => setI(k)}>
                <span className="sh">{chev}</span>
                {String(k + 1).padStart(2, "0")} · {c.k}
              </button>
            ))}
          </div>
          <div className="ind-main">
            <div className="section-head left" style={{ marginBottom: 8 }}>
              <Tag icon={Icon.list}>Getting started</Tag>
              <h2 className="h2 reveal">From the first prompt<br />to your first yes</h2>
              <p className="lead reveal">Start free in the browser, then run Orthex on your own projects with your own key.</p>
            </div>
            <div
              className="ind-view reveal"
              style={{ touchAction: "pan-y" }}
              onPointerDown={(e) => (swipe.current = e.clientX)}
              onPointerUp={(e) => {
                const dx = e.clientX - (swipe.current ?? e.clientX);
                swipe.current = null;
                swiped.current = Math.abs(dx) > 40;
                if (swiped.current) setI((x) => Math.min(n - 1, Math.max(0, x + (dx < 0 ? 1 : -1))));
              }}
            >
              <div className="ind-track" style={{ transform: `translateX(${-i * step}px)` }}>
                {STEPS.map((c, k) => (
                  <div key={c.k} ref={k === 0 ? first : undefined} className={`ind-card ${k === i ? "on" : ""}`} onClick={() => !swiped.current && setI(k)}>
                    <span className="num">{String(k + 1).padStart(2, "0")}</span>
                    <span className="ring" />
                    <h3>{c.t}</h3>
                    <ul>{c.list.map((l) => <li key={l}>{l}</li>)}</ul>
                    <p>{c.d}</p>
                  </div>
                ))}
              </div>
            </div>
            <div className="pager reveal">
              <div className="prog"><i style={{ width: `${((i + 1) / n) * 100}%` }} /></div>
              <div className="nav">
                <button className="nav-btn" aria-label="Previous step" disabled={i === 0} onClick={() => setI((x) => Math.max(0, x - 1))}><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M13 8H4M7.5 4l-4 4 4 4" /></svg></button>
                <button className="nav-btn" aria-label="Next step" disabled={i === n - 1} onClick={() => setI((x) => Math.min(n - 1, x + 1))}>{chev}</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ every way to run it (running columns)

function Ways() {
  const cards: ReactNode[][] = [
    [
      <div className="rcard" key="a"><span className="t">CLI</span><p>Run it in any project folder. The first run asks for your model key.</p><pre className="code">{"npm install -g orthex-code\ncd your-project\northex"}</pre><Link className="btn sm" href="/install#cli">Install the CLI <span className="arr">→</span></Link></div>,
      <div className="rcard" key="b"><span className="big">orthex -p</span><p>One prompt, the result printed, then an exit code your script can check.</p><div className="who"><b>Scripts and CI</b><span>0 done · 1 error · 2 refused · 3 locked</span></div></div>,
      <div className="rcard" key="c"><span className="t">Sessions</span><p>Every conversation is saved on your machine under ~/.orthex. Open one with /sessions and carry on.</p></div>,
    ],
    [
      <div className="rcard" key="d"><span className="t">MCP server</span><p>Give Claude Code, Cursor or Claude Desktop a coding agent of its own.</p><pre className="code">{"claude mcp add orthex -- \\\n  npx -y orthex-code mcp"}</pre><Link className="btn sm" href="/install#mcp">MCP setup <span className="arr">→</span></Link></div>,
      <div className="rcard" key="e"><span className="big">auto-edit</span><p>An MCP task never runs above auto-edit: commands still ask, and an &quot;always&quot; answer is not remembered.</p><div className="who"><b>orthex_task · orthex_status</b><span>reply, files changed, commands run</span></div></div>,
      <div className="rcard" key="f"><span className="t">One window</span><p>When Orthex is already open for that folder, the task runs there and you answer each permission yourself.</p></div>,
    ],
    [
      <div className="rcard" key="g"><span className="t">Desktop (Windows)</span><p>Pick a folder, paste your key (stored with Windows&apos; own key storage) and log in with /login.</p><Link className="btn sm ghost" href="/install#desktop">Download <span className="arr">→</span></Link></div>,
      <div className="rcard" key="h"><span className="big">{BRAND.minHold.split(" ")[0]}</span><p>{`Of ${BRAND.ticker} held unlocks the CLI, the desktop app and MCP. The web demo stays free.`}</p><div className="who"><b>Holder login</b><span>one signature · no gas · no approval</span></div></div>,
      <div className="rcard" key="i"><span className="t">Web demo</span><p>The orange terminal in your browser with DEMO replies, for trying it before you install.</p><Link className="btn sm ghost" href={BRAND.terminalHref}>Open it</Link></div>,
    ],
  ];
  return (
    <section className="section">
      <div className="container wide">
        <div className="plate dark is-bottom">
          <div className="section-head">
            <Tag icon={Icon.code}>Every way to run it</Tag>
            <h2 className="h2 reveal">A CLI, a desktop app<br />and an MCP server</h2>
          </div>
          <div className="cols3">
            {cards.map((col, k) => (
              <div key={k} className={`col ${k === 1 ? "rev" : ""}`} style={{ ["--speed" as string]: `${46 + k * 8}s` }}>
                {[...col, ...col].map((c, j) => (j < col.length ? c : <div className="rep" key={`r${j}`} aria-hidden>{c}</div>))}
                {[...col, ...col].map((c, j) => <div className="dup" key={`d${j}`} aria-hidden>{c}</div>)}
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ access tiers

function Access() {
  return (
    <section id="access" className="section">
      <div className="container">
        <div className="section-head">
          <Tag icon={Icon.wallet}>Access</Tag>
          <h2 className="h2 reveal">Get started with Orthex</h2>
          <p className="lead reveal">Try it free in the browser. Hold {BRAND.minHold} to run it on your own projects.</p>
        </div>
        <div className="tiers">
          {ACCESS_TIERS.map((t, i) => (
            <div key={t.name} className={`frame reveal tier ${i === 1 ? "featured" : ""}`} style={{ ["--d" as string]: `${i * 0.07}s` }}>
              <div className="inner">
                <span className="eyebrow">{t.name}</span>
                <div className="price"><b>{t.price}</b><span>{t.unit}</span></div>
                <p className="muted" style={{ margin: 0 }}>{t.body}</p>
                <span className="use">{t.usage}</span>
                {t.note && <span className="faint" style={{ fontSize: 13 }}>{t.note}</span>}
                <Link className={`btn ${i === 1 ? "" : "ghost"}`} href={t.href} style={{ marginTop: "auto", width: "fit-content" }}>{t.cta} <span className="arr">→</span></Link>
              </div>
            </div>
          ))}
        </div>
        <p className="faint reveal" style={{ textAlign: "center", fontSize: 13, marginTop: 24 }}>{ACCESS_FOOTNOTE}</p>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ FAQ (with the example answers)

const FAQ: [string, string][] = [
  ["What is Orthex?", "A bring-your-own-key AI coding agent. It reads, edits and tests your project with your own model key, as a CLI, a Windows desktop app or an MCP server, and shows its work in an orange terminal."],
  ["Which models can it use?", "Anthropic, OpenAI, Google, OpenRouter, or a local Ollama model with no key at all. Switch with /model; each provider bills you directly at its own prices."],
  ["Does my code or key go through Orthex?", "No. Orthex calls your model provider straight from your machine. The site only checks your wallet at login; it never sees your prompts, your code or your key."],
  ["How does holder access work?", `Hold ${BRAND.minHold} and run orthex login: your wallet signs one message. No gas, no approval and no deposit. The amount is valued at the DEX price when you log in.`],
  ["Can it change files without asking?", "Only if you choose so. In ask mode every edit and every command waits for your yes. auto-edit lets edits through except under .git/; full asks nothing and warns you when it starts."],
  ["What does an answer look like?", `${AGENT_ANSWERS[0]!.quote} (${AGENT_ANSWERS[0]!.asked})`],
];

function Faq() {
  return (
    <section id="faq" className="section">
      <div className="container">
        <div className="frame faq-frame reveal">
          <div className="inner">
            <div className="faq-plate">
              <div className="stack" style={{ gap: 12 }}>
                <span className="eyebrow" style={{ color: "#b7b5a9" }}>FAQ</span>
                <h2 className="h2">Frequently asked questions</h2>
              </div>
              <div className="faq">
                {FAQ.map(([q, a]) => (
                  <details key={q}>
                    <summary>{q}</summary>
                    <div className="body"><p>{a}</p></div>
                  </details>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ call to action

function Cta() {
  return (
    <section className="section" style={{ paddingBottom: 0 }}>
      <div className="container wide" style={{ padding: "0 24px" }}>
        <div className="cta-wrap reveal">
          <div className="side-col frame soft">
            <div className="inner">
              <h2 className="h2">Still fixing it by hand?</h2>
              <p className="muted" style={{ margin: 0 }}><i>Ask once, then say yes.</i></p>
              <div className="stack" style={{ marginTop: "auto", gap: 14 }}>
                <span style={{ fontWeight: 600 }}>Or install it now</span>
                <Link className="btn ghost" href={BRAND.installHref} style={{ width: "fit-content" }}>Install Orthex <span className="arr">→</span></Link>
              </div>
            </div>
          </div>
          <div className="main-col frame soft">
            <div className="inner">
              <div className="stack" style={{ gap: 10 }}>
                <span style={{ fontWeight: 700, color: "var(--ink)" }}>Ask the agent</span>
                <PromptBox light />
                <span className="hint">Describe a task in plain words. The web demo opens with your prompt; nothing is installed or signed.</span>
              </div>
              <div className="qa-grid">
                <div className="qa"><b>Your own key</b><span>billed by your provider</span></div>
                <div className="qa"><b>Asks before it acts</b><span>a diff before every edit</span></div>
                <div className="qa"><b>Free to try</b><span>the web demo needs nothing</span></div>
              </div>
              <div className="row wrap" style={{ gap: 16 }}>
                <Link className="btn" href={BRAND.terminalHref}>Open app <span className="arr">→</span></Link>
                <Link className="btn ghost" href={BRAND.installHref}>Install Orthex</Link>
                <Link className="btn link" href={BRAND.links.docs}>Read the docs</Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function Landing() {
  return (
    <SitePage>
      <Hero />
      <How />
      <Capabilities />
      <Numbers />
      <Cases />
      <Steps />
      <Ways />
      <Access />
      <Faq />
      <Cta />
    </SitePage>
  );
}
