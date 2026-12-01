// /docs: the Orthex whitepaper. Copy lives in lib/landing/whitepaper.ts.
import Link from "next/link";
import { BRAND, NAV } from "@/lib/landing/content";
import { PAPER, PAPER_SECTIONS, type PaperBlock } from "@/lib/landing/whitepaper";
import { Logo } from "./chrome";
import { Container, PillLink } from "./primitives";

function Block({ b, fill }: { b: PaperBlock; fill: (t: string) => string }) {
  switch (b.kind) {
    case "p":
      return <p className="text-body leading-[1.5] break-words text-ink">{fill(b.text)}</p>;
    case "note":
      return (
        <p className="rounded-card border-l-2 border-accent bg-accent/[0.06] px-3 py-2.5 text-body leading-[1.5] text-ink">
          {fill(b.text)}
        </p>
      );
    case "list":
      return (
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-body leading-[1.5] text-ink">
          {b.items.map((it) => (
            <li key={it}>{it}</li>
          ))}
        </ul>
      );
    case "table":
      return (
        <div className="overflow-x-auto rounded-card border border-ink/10">
          <table className="w-full min-w-[520px] border-collapse text-left text-body leading-[1.4]">
            <thead>
              <tr className="bg-ink/[0.04]">
                {b.head.map((h) => (
                  <th key={h} scope="col" className="px-3 py-2 font-medium text-ink">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r) => (
                <tr key={r[0]} className="border-t border-ink/10 align-top">
                  {r.map((c, i) => (
                    <td key={i} className={`px-3 py-2 ${i > 0 ? "text-ink-muted" : b.mono ? "font-mono text-[12px] text-ink md:text-[13px]" : "font-medium text-ink"}`}>
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

/** `contract`: the address set in /admin, or the "to be announced" text; fills {{contract}} in the copy. */
export function Whitepaper({ contract }: { contract: string }) {
  const fill = (t: string) => t.replaceAll("{{contract}}", contract);
  return (
    <div data-landing className="min-h-dvh font-sans text-ink">
      <header className="flex items-center justify-between px-page-gutter py-5">
        <Link href="/" aria-label={`Back to ${BRAND.name}`} className="interactive-quiet">
          <Logo />
        </Link>
        <div className="flex items-center gap-2.5">
          <PillLink href={BRAND.installHref} label="Install" tone="quiet" className="max-sm:hidden" />
          <PillLink href={BRAND.terminalHref} label={NAV.cta.label} />
        </div>
      </header>

      <main className="pt-10 pb-section">
        <Container className="flex flex-col items-center gap-5 text-center">
          <p className="text-label text-ink-muted">{PAPER.eyebrow}</p>
          <h1
            className="font-display text-heading font-black text-ink"
            style={{ fontVariationSettings: '"ROND" 100' }}
          >
            {PAPER.title.map((l) => (
              <span key={l} className="block">
                {l}
              </span>
            ))}
          </h1>
          <p className="max-w-[560px] text-body leading-[1.5] text-ink-muted">{PAPER.abstract}</p>
        </Container>

        <Container className="mt-grid grid max-w-[calc(980px+2*var(--spacing-page-gutter))] gap-gutter lg:grid-cols-[200px_minmax(0,1fr)]">
          <nav aria-label={PAPER.toc} className="lg:sticky lg:top-6 lg:self-start">
            <p className="mb-2 text-label text-ink-muted">{PAPER.toc}</p>
            <ol className="flex flex-wrap gap-x-4 gap-y-1.5 text-body lg:flex-col">
              {PAPER_SECTIONS.map((s, i) => (
                <li key={s.id}>
                  <a href={`#${s.id}`} className="interactive-quiet text-ink">
                    <span className="mr-1.5 font-mono text-ink-faint">{String(i + 1).padStart(2, "0")}</span>
                    {s.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>

          <article className="flex min-w-0 flex-col gap-gutter">
            {PAPER_SECTIONS.map((s, i) => (
              <section key={s.id} id={s.id} className="surface-plate flex scroll-mt-6 flex-col gap-3.5 rounded-card p-4 md:p-6">
                <h2 className="flex items-baseline gap-2.5 text-subheading text-ink">
                  <span className="font-mono text-body text-ink-faint">{String(i + 1).padStart(2, "0")}</span>
                  {s.title}
                </h2>
                {s.blocks.map((b, j) => (
                  <Block key={j} b={b} fill={fill} />
                ))}
              </section>
            ))}
            <p className="pt-2 text-center text-body text-ink-muted">
              <Link href={BRAND.installHref} className="interactive-quiet text-ink underline">
                Install Orthex
              </Link>
              {" · "}
              <Link href="/" className="interactive-quiet text-ink underline">
                Back to {BRAND.name}
              </Link>
            </p>
          </article>
        </Container>
      </main>
    </div>
  );
}
