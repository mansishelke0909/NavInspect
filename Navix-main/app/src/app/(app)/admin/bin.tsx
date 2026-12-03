import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { Body, EmptyState, ErrorText, Grid, Loading, Screen } from "@/components/ui";
import { RequestCard } from "@/components/RequestCard";
import { listBinned } from "@/lib/requests";
import type { RequestRow } from "@/lib/types";

export default function BinScreen() {
  const [rows, setRows] = useState<RequestRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useFocusEffect(useCallback(() => { listBinned().then(r => { setRows(r.data); setError(r.error); }); }, []));
  if (!rows && !error) return <Loading />;
  return (
    <Screen wide>
      <Body muted>Requests moved to the bin. The client and providers cannot see them. Open one to restore it, or to delete it permanently with its quotes, fees, reports, rating and history.</Body>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {rows?.length ? (
        <Grid min={320}>
          {rows.map(r => <RequestCard key={r.id} request={r} showClient />)}
        </Grid>
      ) : <EmptyState title="The bin is empty" text="Use Delete request on any request to move it here." />}
    </Screen>
  );
}
