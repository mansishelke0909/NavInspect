// The report viewer: the PDF on the left, its notes on the right (stacked on narrow screens). Opened from a request
// or job; the link to the file lasts 5 minutes and is renewed when the screen is opened again.
import { useEffect, useState } from "react";
import { View } from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { PdfFrame } from "@/components/PdfFrame";
import { Body, Button, Card, ErrorText, Heading, Loading, SectionTitle, useWide } from "@/components/ui";
import { reportInfo, reportLink } from "@/lib/reports";
import { space } from "@/lib/theme";

export default function ReportViewer() {
  const { path } = useLocalSearchParams<{ path: string }>();
  const { title, notes } = reportInfo(path ?? "");
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wide = useWide();
  useEffect(() => { if (path) reportLink(path).then(r => { setUrl(r.url); setError(r.error); }); }, [path]);

  const side = (
    <View style={{ gap: space.md, width: wide ? 320 : "100%" }}>
      <Heading>{title || "Report"}</Heading>
      {notes ? <Card><SectionTitle>Notes</SectionTitle>{notes.split("\n").map((l, i) => <Body key={i}>{l}</Body>)}</Card> : null}
      {url ? <Body muted>Use the viewer's own buttons to zoom, print or download the PDF.</Body> : null}
      <Button label="Back" kind="plain" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />
    </View>
  );
  return (
    <>
      <Stack.Screen options={{ title: title || "Report" }} />
      <View style={{ flex: 1, flexDirection: wide ? "row" : "column", gap: space.lg, padding: space.lg }}>
        {wide ? null : side}
        <View style={{ flex: 1, minHeight: 480 }}>
          {error ? <ErrorText>{error}</ErrorText> : url ? <PdfFrame url={url} title={title || "Report"} /> : <Loading />}
        </View>
        {wide ? side : null}
      </View>
    </>
  );
}
