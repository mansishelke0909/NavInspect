import { useCallback, useState } from "react";
import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { RequestCard } from "@/components/RequestCard";
import { Body, Button, Callout, Card, Detail, DetailGrid, EmptyState, ErrorText, Grid, Heading, Loading, Row, Screen, SectionTitle } from "@/components/ui";
import { adminDeleteClient, listClientRequests, listClients, type ClientListItem } from "@/lib/clients";
import { formatStamp } from "@/lib/requests";
import type { RequestRow } from "@/lib/types";

/** Statuses in which a provider is booked: the client cannot be deleted until the job is finished or binned. */
const BOOKED = ["approved", "attending", "report_under_review", "report_released"];
/** Statuses that are closed when the client is deleted. */
const CLOSES = ["submitted", "offered", "quoted", "quote_declined", "quote_accepted", "nominated"];

export default function ClientReview() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [client, setClient] = useState<ClientListItem | null | undefined>(undefined);
  const [requests, setRequests] = useState<RequestRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [list, reqs] = await Promise.all([listClients(), listClientRequests(id)]);
    setClient(list.data.find(c => c.id === id) ?? null);
    setRequests(reqs.data);
    setError(list.error ?? reqs.error);
  }, [id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (client === undefined) return <Loading />;
  if (!client) return <Screen><Stack.Screen options={{ title: "Client" }} />{error ? <ErrorText>{error}</ErrorText> : <ErrorText>Client not found. The account may have been deleted.</ErrorText>}</Screen>;

  const booked = requests.filter(r => BOOKED.includes(r.status));
  const closing = requests.filter(r => CLOSES.includes(r.status));

  return (
    <Screen>
      <Stack.Screen options={{ title: "Client" }} />
      <Card>
        <Heading>{client.full_name ?? client.email}</Heading>
        <DetailGrid>
          <Detail label="Email" value={client.email + (client.email_confirmed ? "" : " (not confirmed)")} />
          <Detail label="Company" value={client.company ?? "Not given"} />
          <Detail label="Phone" value={client.phone ?? "Not given"} />
          <Detail label="WhatsApp" value={client.whatsapp ?? "Not given"} />
          <Detail label="Registered" value={formatStamp(client.registered_at)} />
          <Detail label="Last signed in" value={client.last_sign_in_at ? formatStamp(client.last_sign_in_at) : "Never"} />
        </DetailGrid>
      </Card>
      {error ? <ErrorText>{error}</ErrorText> : null}

      <SectionTitle>Requests ({requests.length})</SectionTitle>
      {requests.length ? <Grid min={320}>{requests.map(r => <RequestCard key={r.id} request={r} />)}</Grid>
        : <EmptyState title="No requests" text="This client has not posted a request, or their requests are in the bin." />}

      <DeleteClient id={id} name={client.full_name ?? client.email} booked={booked.map(r => r.ref)} closing={closing.map(r => r.ref)} />
    </Screen>
  );
}

function DeleteClient({ id, name, booked, closing }: { id: string; name: string; booked: string[]; closing: string[] }) {
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true); setError(null);
    const r = await adminDeleteClient(id);
    setBusy(false);
    if (r.error) { setError(r.error); return; }
    router.replace("/admin/clients");
  }

  return (
    <>
      <SectionTitle>Delete client</SectionTitle>
      <Card>
        <Body muted>Removes the client from NavInspect: their sign-in, contact details and notices are erased and the email can register again as a new account. Requests, quotes, reports, ratings and invoice status stay in Navium's records under "Deleted user". Requests not yet approved are closed, and providers asked for a fee are told the job is withdrawn.</Body>
        {booked.length ? (
          <Callout tone="warn">A provider is booked on {booked.join(", ")}. Complete the job, or move the request to the bin, before deleting this client.</Callout>
        ) : null}
        {error ? <ErrorText>{error}</ErrorText> : null}
        {confirm ? (
          <>
            <Body>Delete {name} permanently? This cannot be undone.{closing.length ? ` ${closing.join(", ")} will be closed.` : ""}</Body>
            <Row>
              <Button label="Yes, delete client" kind="danger" onPress={remove} busy={busy} />
              <Button label="Back" kind="plain" onPress={() => setConfirm(false)} disabled={busy} />
            </Row>
          </>
        ) : (
          <Button label="Delete client" kind="danger" onPress={() => setConfirm(true)} disabled={booked.length > 0} />
        )}
      </Card>
    </>
  );
}
