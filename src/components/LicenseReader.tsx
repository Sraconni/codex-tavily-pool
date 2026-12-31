import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "@/i18n";
import { Button, Icon, Modal, Note } from "./ui/core";
import * as K from "./icons";

// Vite packages the repository files as local chunks. Never navigate to a URL
// or ask the native process to read a path supplied by the UI.
const documents = {
  gpl: () => import("../../LICENSE?raw"),
  thirdParty: () => import("../../THIRD-PARTY-NOTICES.txt?raw"),
};

export function LicenseReader({
  document,
  onDismiss,
}: {
  document: keyof typeof documents;
  onDismiss: () => void;
}) {
  const t = useLocale();
  const [text, setText] = useState<string | null>();
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const page = useRef<HTMLPreElement>(null);
  const match = useRef<HTMLElement>(null);
  const gpl = document === "gpl";
  const title = gpl ? t.license("GPL-3.0") : t.thirdPartyLicenses;

  useEffect(() => {
    let active = true;
    documents[document]().then(
      (content) => {
        if (active) setText(content.default);
      },
      () => {
        if (active) setText(null);
      },
    );
    return () => {
      active = false;
    };
  }, [document]);

  const positions = useMemo(() => {
    const hits: number[] = [];
    if (!text || !query) return hits;
    const pattern = new RegExp(query.replace(/[.*+?^$()|[\]{}\\]/g, "\\$&"), "gi");
    for (const hit of text.matchAll(pattern)) hits.push(hit.index);
    return hits;
  }, [query, text]);
  const start = positions[current];
  const move = (step: number) => {
    if (positions.length) setCurrent((current + step + positions.length) % positions.length);
  };

  useEffect(() => {
    if (match.current) match.current.scrollIntoView({ block: "center" });
    else if (page.current) page.current.scrollTop = 0;
  }, [current, query, text]);

  return (
    <Modal
      title={title}
      intro={gpl ? t.gplSummary : t.noticesSummary}
      onDismiss={onDismiss}
      className="license-dialog"
    >
      <div
        className="license-reader"
        onKeyDown={(event) => {
          if (event.ctrlKey && event.key.toLowerCase() === "f") {
            event.preventDefault();
            input.current?.focus();
            input.current?.select();
          }
        }}
      >
        <div className="license-search">
          <Icon icon={K.Search} size={16} aria-hidden="true" />
          <input
            ref={input}
            type="search"
            data-initial-focus
            placeholder={t.findInLicense}
            aria-label={t.findInLicense}
            value={query}
            maxLength={160}
            onChange={(event) => {
              setQuery(event.target.value);
              setCurrent(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                move(event.shiftKey ? -1 : 1);
              }
            }}
          />
          <small role="status">
            {query && (positions.length ? current + 1 + " / " + positions.length : t.noLicenseMatch)}
          </small>
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={positions.length < 2}
            aria-label={t.previousMatch}
            title={t.previousMatch}
            onClick={() => move(-1)}
          >
            <Icon icon={K.ChevronDown} className="rotate-180" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={positions.length < 2}
            aria-label={t.nextMatch}
            title={t.nextMatch}
            onClick={() => move(1)}
          >
            <Icon icon={K.ChevronDown} />
          </Button>
        </div>
        {text === null ? (
          <Note tone="danger">{t.licenseUnavailable}</Note>
        ) : (
          <pre className="license-text selectable" tabIndex={0} ref={page} lang="en">
            {text === undefined ? (
              t.readingLicense
            ) : start === undefined ? (
              text
            ) : (
              <>
                {text.slice(0, start)}
                <mark ref={match}>{text.slice(start, start + query.length)}</mark>
                {text.slice(start + query.length)}
              </>
            )}
          </pre>
        )}
      </div>
    </Modal>
  );
}
