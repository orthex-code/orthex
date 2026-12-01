"use client";
// /install and /docs in the Orthex docs layout: a dark band, a sticky contents card and a prose column.
import Link from "next/link";
import { useEffect, useState } from "react";
import { BRAND } from "@/lib/landing/content";
import { CLI, DESKTOP, INSTALL, MCP, NPM_URL, PREVIEW_LABEL, RELEASES_URL, type InstallStep } from "@/lib/landing/install";
import { PAPER, PAPER_SECTIONS, type PaperBlock } from "@/lib/landing/whitepaper";
import { SitePage } from "./chrome";
import { CaChip, useSite } from "./token";
import { Copy } from "./ui";

/** Highlights the contents link of the section in view. */
function useActive(ids: string[]) {
  const [on, setOn] = useState(ids[0]);
  useEffect(() => {
    const io = new IntersectionObserver(
      (es) => {
        const vis = es.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (vis[0]) setOn(vis[0].target.id);
      },
      { rootMargin: "-20% 0px -60% 0px" },
    );
    ids.forEach((id) => {
      const el = document.getElementById(id);
      if (el) io.observe(el);
    });
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return on;
}

function Code({ code }: { code: string }) {
  return (
    <div className="code-wrap">
      <pre className="code">{code}</pre>
      <span className="code-copy"><Copy text={code} label="Copy" /></span>
    </div>
  );
}

function Steps({ steps }: { steps: InstallStep[] }) {
  return (
    <ol className="steps-list">
      {steps.map((s) => (
        <li key={s.title}>
          <h3>{s.title}</h3>
          {s.body && <p>{s.body}</p>}
          {s.code && <Code code={s.code} />}
          {s.preview && (
            <>
              <p className="hint" style={{ margin: "10px 0 6px" }}>{PREVIEW_LABEL}</p>
              <Code code={s.preview} />
            </>
          )}
        </li>
      ))}
    </ol>
  );
}

export function InstallPage() {
  const groups = [CLI, MCP, DESKTOP];
  const on = useActive(["before", ...groups.map((g) => g.id)]);
  return (
    <SitePage band>
      <div className="docs">
        <nav aria-label="Contents">
          <div className="eyebrow">Install</div>
          <a href="#before" className={on === "before" ? "on" : ""}>{INSTALL.before.title}</a>
          {groups.map((g) => (
            <a key={g.id} href={`#${g.id}`} className={on === g.id ? "on" : ""}>{g.title}</a>
          ))}
          <div className="eyebrow">More</div>
          <Link href={BRAND.terminalHref}>Web demo</Link>
          <Link href={BRAND.links.docs}>Whitepaper</Link>
        </nav>
        <article className="prose">
          <h1>{INSTALL.title[0]} {INSTALL.title[1]}</h1>
          <p className="lead">{INSTALL.body}</p>
          <section id="before" className="doc-sec">
            <h2>{INSTALL.before.title}</h2>
            <ul>{INSTALL.before.items.map((i) => <li key={i}>{i}</li>)}</ul>
            <div className="notice warn">{INSTALL.before.preview}</div>
          </section>
          {groups.map((g) => (
            <section key={g.id} id={g.id} className="doc-sec">
              <h2>{g.title}</h2>
              <p className="muted">{g.lead}</p>
              <Steps steps={g.steps} />
              {g.id === "desktop" && (
                <div className="row wrap" style={{ gap: 12, marginTop: 8 }}>
                  <a className="btn" href={RELEASES_URL} target="_blank" rel="noreferrer">{DESKTOP.download} <span className="arr">→</span></a>
                  <a className="btn ghost" href={NPM_URL} target="_blank" rel="noreferrer">{DESKTOP.npm}</a>
                </div>
              )}
            </section>
          ))}
          <div className="docs-next">
            <Link href="/">← Back to Orthex</Link>
            <Link href={BRAND.terminalHref}>Open the web demo →</Link>
          </div>
        </article>
      </div>
    </SitePage>
  );
}

function Block({ b, fill }: { b: PaperBlock; fill: (t: string) => string }) {
  switch (b.kind) {
    case "p":
      return <p>{fill(b.text)}</p>;
    case "note":
      return <div className="notice">{fill(b.text)}</div>;
    case "list":
      return <ul>{b.items.map((it) => <li key={it}>{fill(it)}</li>)}</ul>;
    case "table":
      return (
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead><tr>{b.head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>
              {b.rows.map((r) => (
                <tr key={r[0]}>{r.map((c, i) => <td key={i} className={i === 0 && b.mono ? "mono" : undefined}>{fill(c)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

export function DocsPage() {
  const site = useSite();
  const contract = site?.contractAddress ?? BRAND.contractPending;
  const fill = (t: string) => t.replaceAll("{{contract}}", contract);
  const on = useActive(PAPER_SECTIONS.map((s) => s.id));
  return (
    <SitePage band>
      <div className="docs">
        <nav aria-label={PAPER.toc}>
          <div className="eyebrow">{PAPER.toc}</div>
          {PAPER_SECTIONS.map((s) => (
            <a key={s.id} href={`#${s.id}`} className={on === s.id ? "on" : ""}>{s.title}</a>
          ))}
          <div className="eyebrow">More</div>
          <Link href={BRAND.installHref}>Install</Link>
          <Link href={BRAND.terminalHref}>Web demo</Link>
        </nav>
        <article className="prose">
          <span className="eyebrow">{PAPER.eyebrow}</span>
          <h1 style={{ marginTop: 14 }}>{PAPER.title[0]} {PAPER.title[1]}</h1>
          <p className="lead">{PAPER.abstract}</p>
          <div className="row wrap" style={{ gap: 10, marginBottom: 12 }}><CaChip /></div>
          {PAPER_SECTIONS.map((s) => (
            <section key={s.id} id={s.id} className="doc-sec">
              <h2>{s.title}</h2>
              {s.blocks.map((b, j) => <Block key={j} b={b} fill={fill} />)}
            </section>
          ))}
          <div className="docs-next">
            <Link href={BRAND.installHref}>Install Orthex →</Link>
            <Link href="/">Back to Orthex</Link>
          </div>
        </article>
      </div>
    </SitePage>
  );
}
