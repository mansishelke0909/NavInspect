// The web report viewer: the browser's own PDF reader, inside the page.
import { createElement } from "react";
import { colors, radius } from "@/lib/theme";

export function PdfFrame({ url, title }: { url: string; title: string }) {
  return createElement("iframe", {
    src: url, title,
    style: { flex: 1, width: "100%", height: "100%", minHeight: 480, border: `1px solid ${colors.line}`, borderRadius: radius.md, backgroundColor: colors.surface },
  });
}
