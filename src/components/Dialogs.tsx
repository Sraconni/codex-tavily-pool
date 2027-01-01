import { useLocale } from "@/i18n";
import { useRef, useState, type FormEvent } from "react";
import type { Manager } from "@/hooks/useManager";
import type { KeyRow } from "@/lib/api";
import { nextName, looksLikeKey } from "@/lib/pool";
import { Button, Modal, Note, Switch } from "./ui/core";
import * as K from "./icons";
import { Distribution, ExaUsage, Mask } from "./Detail";
import { LicenseReader } from "./LicenseReader";

function Form({ manager: m, row }: { manager: Manager; row?: KeyRow }) {
  const t = useLocale();
  const keys = m.data?.keys ?? [];
  const [enabled, setEnabled] = useState(row?.enabled ?? true);
  const [replacement, setReplacement] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const name = useRef<HTMLInputElement>(null);
  const group = useRef<HTMLInputElement>(null);
  const token = useRef<HTMLInputElement>(null);
  const last = row?.enabled && !enabled && keys.filter((k) => k.enabled).length === 1;
  function submit(e: FormEvent) {
    e.preventDefault();
    if (m.working) return;
    const value = token.current?.value.trim() || "";
    const label = name.current?.value.trim() || "";
    const team = group.current?.value.trim() || "";
    if (
      !label ||
      looksLikeKey(label) ||
      looksLikeKey(team) ||
      (value && (label.includes(value) || team.includes(value)))
    ) {
      m.setProblem(t.nameRequired);
      return;
    }
    const valid =
      m.provider === "exa"
        ? /^(?!tvly-)[a-z0-9_.-]{16,200}$/i.test(value)
        : /^tvly-[A-Za-z0-9_.-]{16,200}$/.test(value);
    if ((!row || value) && !valid) {
      m.setProblem(m.provider === "exa" ? t.exaRequired : t.keyRequired);
      return;
    }
    if ((last || (row && value)) && !confirm) {
      setConfirm(true);
      return;
    }
    if (token.current) token.current.value = "";
    setConfirm(false);
    setReplacement(false);
    if (row) void m.change({ kind: "edit", team, id: row.id, name: label, enabled, token: value || null });
    else void m.change({ kind: "add", team, name: label, enabled, token: value });
  }
  return (
    <Modal
      title={m.service.name + " · " + (row ? t.editKey : t.addKey)}
      onDismiss={m.close}
      locked={m.working}
      intro={
        row ? (
          <>
            {t.currentKey} <Mask row={row} />
            {t.renameHelp}
          </>
        ) : (
          t.addHelp
        )
      }
    >
      <form
        noValidate
        onSubmit={submit}
        autoComplete="off"
        onChange={() => {
          setConfirm(false);
          m.setProblem("");
        }}
      >
        <label className="field">
          <span>{t.keyName}</span>
          <input
            data-initial-focus
            ref={name}
            maxLength={28}
            required
            defaultValue={row?.name ?? nextName(keys, t.keyPrefix)}
            autoComplete="off"
            disabled={m.working}
            onPaste={(e) => {
              if (looksLikeKey(e.clipboardData.getData("text"))) {
                e.preventDefault();
                m.setProblem(t.pasteKey);
              }
            }}
            onInput={(e) => {
              if (looksLikeKey(e.currentTarget.value)) e.currentTarget.value = "";
            }}
          />
        </label>
        <label className="field">
          <span>{row ? t.optionalKey : "API Key"}</span>
          <input
            type="password"
            spellCheck={false}
            autoComplete="new-password"
            aria-label="API Key"
            ref={token}
            placeholder={m.provider === "exa" ? "Exa API Key" : "tvly-…"}
            required={!row}
            maxLength={256}
            disabled={m.working}
            onChange={(e) => setReplacement(!!e.target.value.trim())}
          />
          <small>{t.maskHelp}</small>
        </label>
        {m.provider === "exa" && (
          <label className="field">
            <span>{t.teamOptional}</span>
            <input
              ref={group}
              maxLength={28}
              autoComplete="off"
              spellCheck={false}
              placeholder={t.defaultTeam}
              defaultValue={row?.team ?? ""}
              disabled={m.working}
              onPaste={(e) => {
                if (looksLikeKey(e.clipboardData.getData("text"))) {
                  e.preventDefault();
                  m.setProblem(t.pasteKey);
                }
              }}
            />
            <small>{t.teamHelp}</small>
          </label>
        )}
        <label className="enable-row">
          {t.rotate}
          <Switch
            aria-label={t.rotate}
            checked={enabled}
            disabled={m.working}
            onCheckedChange={(value) => {
              setEnabled(value);
              setConfirm(false);
            }}
          />
        </label>
        {row && replacement && <Note tone="amber">{t.replaceWarning}</Note>}
        {last && <Note tone="amber">{t.disableWarning}</Note>}
        {m.problem && <Note tone="danger">{m.problem}</Note>}
        <div className="dialog-actions">
          <Button variant="outline" disabled={m.working} onClick={m.close}>
            {t.cancel}
          </Button>
          <Button type="submit" variant={confirm ? "destructive" : "default"} disabled={m.working}>
            {m.working ? t.saving : confirm ? t.confirmChange : row ? t.saveChanges : t.saveKey}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function Help({ manager: m }: { manager: Manager }) {
  const t = useLocale();
  return (
    <Modal title={t.help} intro={t.helpIntro} wide onDismiss={m.close}>
      <div className="help-list">
        <section>
          <h3>{t.start}</h3>
          <ol>
            {t.startHelp.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </section>
        <section className="shortcuts">
          <kbd>Ctrl F</kbd>
          {t.findKey} <kbd>F5</kbd>
          {t.refresh} <kbd>Esc</kbd>
          {t.closePanel}
        </section>
      </div>
      <div className="dialog-actions">
        <Button onClick={m.close} data-initial-focus>
          {t.gotIt}
        </Button>
      </div>
    </Modal>
  );
}

export function Dialogs({ manager: m }: { manager: Manager }) {
  const t = useLocale();
  const d = m.dialog;
  if (!d) return null;
  if (d.kind === "license") return <LicenseReader document={d.document} onDismiss={m.close} />;
  if (d.kind === "help") return <Help manager={m} />;
  if (d.kind === "usage")
    return (
      <Modal title={d.key.name} intro={<Mask row={d.key} />} onDismiss={m.close}>
        {m.provider === "exa" && <ExaUsage row={d.key} />}
        <Distribution calls={d.key.calls} channels={m.data?.channels ?? []} />
      </Modal>
    );
  if (d.kind === "add" || d.kind === "edit")
    return <Form manager={m} row={d.kind === "edit" ? d.key : undefined} />;
  let title = "",
    body = "",
    accept = "",
    danger = false;
  let go: () => void;
  if (d.kind === "setup") {
    ({ title, body, accept, danger = false } = d);
    go = () => void m.component(d.action, d.provider, d.review);
  } else if (d.kind === "import") {
    title = m.service.name + " · " + t.confirmImport;
    body = t.importBody(d.preview.count, d.preview.skipped);
    if (m.provider === "exa") body += "\n\n" + t.teamHelp;
    accept = t.importKeys;
    go = () => void m.acceptImport(d.preview);
  } else if ("key" in d) {
    const key = d.key;
    const removing = d.kind === "delete";
    title = removing ? t.confirmDelete : t.confirmDisable;
    body = `${key.name}　•••• ${key.suffix}\n\n`;
    body += removing ? t.deleteHelp : t.disableHelp;
    if (key.enabled && m.data?.keys.filter((k) => k.enabled).length === 1) body += "\n\n" + t.lastWarning;
    accept = removing ? t.deleteConfirm : t.disableConfirm;
    danger = true;
    go = () =>
      void m.change(
        removing ? { kind: "delete", id: key.id } : { kind: "toggle", id: key.id, enabled: false },
      );
  } else return null;
  const locked = d.kind === "setup" ? !!m.setupAction : m.working;
  return (
    <Modal title={title} intro={body} onDismiss={m.close} locked={locked}>
      {m.problem && <Note tone="danger">{m.problem}</Note>}
      {locked && (
        <Note tone="blue" icon={K.Clock}>
          {t.processing}
        </Note>
      )}
      <div className="dialog-actions">
        <Button variant="outline" data-initial-focus disabled={locked} onClick={m.close}>
          {t.cancel}
        </Button>
        <Button variant={danger ? "destructive" : "default"} disabled={locked} onClick={go}>
          {accept}
        </Button>
      </div>
    </Modal>
  );
}
