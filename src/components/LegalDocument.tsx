// Copyright (c) 2026. Licensed under AGPLv3.
import { LEGAL_CONTACT, type LegalDoc } from "@/lib/legal";

/** "Label: text" paragraphs show the label in bold (lib/legal.ts). */
const Paragraph = ({ text }: { text: string }) => {
  const match = /^([A-Z][A-Za-z ,./-]{0,40}): (.*)$/s.exec(text);
  return (
    <p className="mt-2 text-base text-muted-foreground">
      {match ? (
        <>
          <strong className="font-semibold text-text-primary">{match[1]}:</strong> {match[2]}
        </>
      ) : (
        text
      )}
    </p>
  );
};

/** The text of the privacy policy or terms of use, shared by the in-app dialog and the public web page. */
const LegalDocument = ({ doc, showTitle = true }: { doc: LegalDoc; showTitle?: boolean }) => (
  <article dir="ltr" lang="en" className="text-start">
    {showTitle && <h1 className="text-2xl font-bold text-text-primary">Open Keep {doc.title}</h1>}
    <p className="mt-2 text-sm text-muted-foreground">Last updated {doc.updated}</p>
    <p className="mt-4 text-base text-text-primary">{doc.intro}</p>
    {doc.sections.map((section) => (
      <section key={section.title} className="mt-7">
        <h2 className="text-lg font-semibold text-text-primary">{section.title}</h2>
        {section.body.map((paragraph) => (
          <Paragraph key={paragraph} text={paragraph} />
        ))}
      </section>
    ))}
    <section className="mt-7">
      <h2 className="text-lg font-semibold text-text-primary">Contact</h2>
      <p className="mt-2 text-base text-muted-foreground">
        Jack Barker Apps, United Kingdom.{" "}
        <a className="text-brand underline" href={`mailto:${LEGAL_CONTACT}`}>
          {LEGAL_CONTACT}
        </a>
      </p>
    </section>
  </article>
);

export default LegalDocument;
