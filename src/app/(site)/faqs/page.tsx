"use client";

import { useAtomValue } from "jotai";
import { faqAtom, isLoadingAtom } from "@/store/global-store";
import { sanitizeHTML } from "@/utils/sanitize-utils";

export default function FaqsPage() {
  const questions = useAtomValue(faqAtom) ?? [];
  const loading = useAtomValue(isLoadingAtom);
  return (
    <section className="mx-auto max-w-4xl px-5 py-10">
      <h1 className="mb-6 text-3xl font-bold">Frequently asked questions</h1>
      {questions.map(({ question, answer }, index) => (
        <details key={index} className="border-b py-4">
          <summary className="cursor-pointer font-medium">{question}</summary>
          <div className="dangerous-html mt-3" dangerouslySetInnerHTML={{ __html: sanitizeHTML(answer) }} />
        </details>
      ))}
      {!questions.length && (loading ? <p>Loading questions…</p> : (
        <p>Have a question? <a className="underline" href="/contact-us">Contact us</a></p>
      ))}
    </section>
  );
}
