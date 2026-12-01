"use client";
// /install: install guide for the CLI, the MCP server and the desktop app. Copy lives in lib/landing/install.ts.
import Link from "next/link";
import { useState } from "react";
import { BRAND } from "@/lib/landing/content";
import {
  CLI,
  DESKTOP,
  INSTALL,
  INSTALL_FOOTER,
  MCP,
  NPM_URL,
  PREVIEW_LABEL,
  RELEASES_URL,
  type InstallStep,
} from "@/lib/landing/install";
import { Logo } from "./chrome";
import { Container, Heading, PillLink } from "./primitives";

function CodeBlock({ code, lang }: { code: string; lang?: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked: the text is still selectable */
    }
  }
  return (
    <div className="flex min-w-0 items-start rounded-card bg-ink text-on-ink">
      <pre className="min-w-0 flex-1 overflow-x-auto p-3 font-mono text-[12px] leading-[1.5] md:text-[13px]">
        <code data-lang={lang}>{code}</code>
      </pre>
      <button
        type="button"
        onClick={copy}
        aria-label="Copy to clipboard"
        className="interactive-quiet m-2 shrink-0 rounded-pill bg-on-ink/15 px-2 py-1 text-label text-on-ink"
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function Steps({ steps }: { steps: InstallStep[] }) {
  return (
    <ol className="flex flex-col gap-5">
      {steps.map((s, i) => (
        <li key={s.title} className="grid grid-cols-[24px_minmax(0,1fr)] gap-x-3 gap-y-2">
          <span className="font-display text-subheading leading-none font-black text-ink" aria-hidden="true">
            {i + 1}
          </span>
          <div className="flex min-w-0 flex-col gap-2">
            <h3 className="text-body font-medium text-ink">{s.title}</h3>
            {s.code && <CodeBlock code={s.code} lang={s.lang} />}
            {s.body && <p className="text-body text-ink-muted">{s.body}</p>}
            {s.preview && (
              <>
                <p className="text-label text-ink-muted">{PREVIEW_LABEL}</p>
                <CodeBlock code={s.preview} />
              </>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Way({
  id,
  title,
  lead,
  steps,
  actions,
}: {
  id: string;
  title: string;
  lead: string;
  steps: InstallStep[];
  actions?: React.ReactNode;
}) {
  return (
    <section id={id} className="surface-plate flex scroll-mt-24 flex-col gap-5 rounded-card p-4 md:p-6">
      <div className="flex flex-col gap-1.5">
        <h2 className="font-display text-title font-black text-ink" style={{ fontVariationSettings: '"ROND" 100' }}>
          {title}
        </h2>
        <p className="text-body text-ink-muted">{lead}</p>
      </div>
      <Steps steps={steps} />
      {actions && <div className="flex flex-wrap gap-2.5">{actions}</div>}
    </section>
  );
}

export function InstallGuide() {
  return (
    <div data-landing className="min-h-dvh font-sans text-ink">
      <header className="flex items-center justify-between px-page-gutter py-5">
        <Link href="/" aria-label={INSTALL_FOOTER.back} className="interactive-quiet">
          <Logo />
        </Link>
        <PillLink href={BRAND.terminalHref} label={INSTALL_FOOTER.demo} />
      </header>

      <main className="flex flex-col gap-grid pt-10 pb-section">
        <Container className="flex flex-col items-center gap-5 text-center">
          <Heading lines={INSTALL.title} variant="display" as="h1" />
          <p className="max-w-copy text-body text-ink-muted">{INSTALL.body}</p>
          <nav aria-label="Install options" className="flex flex-wrap justify-center gap-2.5">
            {INSTALL.jump.map((j) => (
              <PillLink key={j.href} href={j.href} label={j.label} tone="quiet" />
            ))}
          </nav>
        </Container>

        <Container className="flex max-w-[calc(760px+2*var(--spacing-page-gutter))] flex-col gap-gutter">
          <section className="surface-plate flex flex-col gap-3 rounded-card p-4 md:p-6">
            <h2 className="text-subheading text-ink">{INSTALL.before.title}</h2>
            <ul className="flex list-disc flex-col gap-1.5 pl-5 text-body text-ink-muted">
              {INSTALL.before.items.map((it) => (
                <li key={it}>{it}</li>
              ))}
            </ul>
            <p className="rounded-card border border-warning/40 bg-warning/10 p-3 text-body text-ink">{INSTALL.before.preview}</p>
          </section>

          <Way {...CLI} actions={<PillLink href={NPM_URL} label={DESKTOP.npm} tone="quiet" />} />
          <Way {...MCP} />
          <Way {...DESKTOP} actions={<PillLink href={RELEASES_URL} label={DESKTOP.download} />} />

          <footer className="flex flex-col items-center gap-2.5 pt-5 text-center">
            <Link href="/" className="interactive-quiet text-body text-ink underline">
              {INSTALL_FOOTER.back}
            </Link>
          </footer>
        </Container>
      </main>
    </div>
  );
}
