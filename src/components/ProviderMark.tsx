import type { Provider } from "@/lib/api";
import tavily from "@/assets/providers/tavily-mark-black.svg";
import tavilyDark from "@/assets/providers/tavily-mark-offwhite.svg";
import exa from "@/assets/providers/exa-logomark-blue.svg";
import exaDark from "@/assets/providers/exa-logomark-white.svg";

// Official light/dark artwork. The adjacent text provides the accessible name.
const marks = {
  tavily: [tavily, tavilyDark],
  exa: [exa, exaDark],
};

export function ProviderMark({ id }: { id: Provider }) {
  const [light, dark] = marks[id];
  return (
    <span className="provider-mark" aria-hidden="true">
      <img alt="" src={light} draggable="false" />
      <img alt="" src={dark} draggable="false" />
    </span>
  );
}
