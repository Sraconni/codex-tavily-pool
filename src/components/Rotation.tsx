import { DropdownMenu } from "radix-ui";
import { useLocale } from "@/i18n";
import type { Manager } from "@/hooks/useManager";
import type { Snapshot } from "@/lib/api";
import { Icon } from "./ui/core";
import * as K from "./icons";

export function ToolChoice({ manager: m, data }: { manager: Manager; data: Snapshot }) {
  const t = useLocale();
  const tool = data.channels[m.toolIndex];
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        className="tool-choice"
        aria-label={t.tool + " · " + t[tool]}
        disabled={m.working}
      >
        {t.nextTool(t[tool])} <Icon icon={K.ChevronDown} size={13} trigger="none" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="menu tool-options"
          aria-label={t.tool}
        >
          <DropdownMenu.RadioGroup
            value={tool}
            onValueChange={(value) => {
              const index = data.channels.findIndex((name) => name === value);
              if (index >= 0) m.setTool(index);
            }}
          >
            {data.channels.map((name) => (
              <DropdownMenu.RadioItem key={name} className="menu-item" value={name}>
                {t[name]}
                <code>{m.service.tools[name]}</code>
                <DropdownMenu.ItemIndicator>
                  <Icon icon={K.Check} size={14} trigger="none" />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
