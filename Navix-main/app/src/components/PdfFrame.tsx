// On phones a PDF opens in the in-app browser instead (see openReport); this button opens it again.
import * as WebBrowser from "expo-web-browser";
import { Button } from "./ui";

export function PdfFrame({ url }: { url: string; title: string }) {
  return <Button label="Open the PDF" onPress={() => { WebBrowser.openBrowserAsync(url); }} />;
}
