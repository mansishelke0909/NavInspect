import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanDocName, documentChoices, documentGaps, documentSuggestions, parseAmount, parseHours, parseCoordinates, parseDate, parseDocumentList, safeFileName, todayUtc, newPasswordProblem, resetCodeProblem, contactsInText } from "../src/lib/checks.ts";

const sire = { id: "s1", name: "SIRE 2.0 inspection", required_documents: ["CV", "SIRE 2.0 accreditation"] };
const draft = { id: "s2", name: "Draft survey", required_documents: ["CV", "Surveyor licence"] };
const today = "2026-10-22";

test("no gaps when every required document is uploaded and valid", () => {
  const docs = [{ doc_type: "cv", expires_on: null }, { doc_type: " SIRE 2.0 Accreditation ", expires_on: "2027-01-01" }];
  assert.deepEqual(documentGaps([sire, draft], ["s1"], docs, today), []);
});

test("missing and expired documents are reported per offered service only", () => {
  const docs = [{ doc_type: "CV", expires_on: null }, { doc_type: "SIRE 2.0 accreditation", expires_on: "2026-10-21" }];
  assert.deepEqual(documentGaps([sire, draft], ["s1", "s2"], docs, today), [
    { serviceId: "s1", service: "SIRE 2.0 inspection", missing: [], expired: ["SIRE 2.0 accreditation"] },
    { serviceId: "s2", service: "Draft survey", missing: ["Surveyor licence"], expired: [] },
  ]);
});

test("a document expiring today still counts; one valid copy is enough", () => {
  const docs = [{ doc_type: "CV", expires_on: null }, { doc_type: "SIRE 2.0 accreditation", expires_on: "2026-01-01" }, { doc_type: "SIRE 2.0 accreditation", expires_on: today }];
  assert.deepEqual(documentGaps([sire], ["s1"], docs, today), []);
});

test("list numbering on a requirement does not make it a different document", () => {
  const rightship = { id: "s3", name: "Pre RightShip 3.2 Inspection", required_documents: ["1. CV", "2. Auditor Certificate", "3. Passport"] };
  const docs = [{ doc_type: "CV", expires_on: null }, { doc_type: "auditor certificate", expires_on: null }];
  assert.deepEqual(documentGaps([rightship], ["s3"], docs, today), [{ serviceId: "s3", service: "Pre RightShip 3.2 Inspection", missing: ["Passport"], expired: [] }]);
});

test("document names lose list numbering only", () => {
  assert.equal(cleanDocName(" 2.  Auditor   Certificate "), "Auditor Certificate");
  assert.equal(cleanDocName("3) Passport"), "Passport");
  assert.equal(cleanDocName("(1) CV"), "CV");
  assert.equal(cleanDocName("SIRE 2.0 accreditation"), "SIRE 2.0 accreditation");
  assert.equal(cleanDocName("3.2 RightShip"), "3.2 RightShip");
});

test("a provider picks each document type once across services", () => {
  const audit = { id: "a", name: "ISM audit", required_documents: ["Auditor Certificate", "Identification Documents"] };
  const rs = { id: "r", name: "RightShip", required_documents: ["1. CV", "2. Auditor Certificate", "3. Identification documents"] };
  assert.deepEqual(documentChoices([audit, rs], ["a", "r"]), ["CV", "Auditor Certificate", "Identification Documents"]);
});

test("admin is offered names other services already use", () => {
  const services = [
    { id: "a", name: "ISM audit", required_documents: ["Auditor Certificate", "Identification Documents"] },
    { id: "b", name: "RightShip", required_documents: ["1. CV"] },
  ];
  assert.deepEqual(documentSuggestions(services, "c", "auditor certificate\n"), ["CV", "Identification Documents"]);
  assert.deepEqual(documentSuggestions(services, "a", ""), ["CV"]);
});

test("amounts", () => {
  assert.equal(parseAmount(""), null);
  assert.equal(parseAmount("1500"), 1500);
  assert.equal(parseAmount("1,500.50"), 1500.5);
  assert.equal(parseAmount("0"), "invalid");
  assert.equal(parseAmount("-5"), "invalid");
  assert.equal(parseAmount("12.345"), "invalid");
  assert.equal(parseAmount("abc"), "invalid");
});

test("hours", () => {
  assert.equal(parseHours(""), null);
  assert.equal(parseHours("24"), 24);
  assert.equal(parseHours("0"), "invalid");
  assert.equal(parseHours("1.5"), "invalid");
  assert.equal(parseHours("721"), "invalid");
});

test("coordinates", () => {
  assert.equal(parseCoordinates("", ""), null);
  assert.deepEqual(parseCoordinates("14.5995", "120.9842"), { lat: 14.5995, lon: 120.9842 });
  assert.deepEqual(parseCoordinates("-33.86", "-151.2"), { lat: -33.86, lon: -151.2 });
  assert.equal(parseCoordinates("95", "120"), "invalid");
  assert.equal(parseCoordinates("14.5", ""), "invalid");
  assert.equal(parseCoordinates("14,5", "120"), "invalid");
});

test("dates", () => {
  assert.equal(parseDate("2027-02-28"), "2027-02-28");
  assert.equal(parseDate("2027-02-30"), null);
  assert.equal(parseDate("28/02/2027"), null);
});

test("required documents list", () => {
  assert.deepEqual(parseDocumentList("CV\n\n  SIRE 2.0   accreditation \ncv\nMaster CoC"), ["CV", "SIRE 2.0 accreditation", "Master CoC"]);
  assert.deepEqual(parseDocumentList("1. CV\n2. Auditor Certificate\ncv"), ["CV", "Auditor Certificate"]);
});

test("file names are made safe for storage", () => {
  assert.equal(safeFileName("My CV (2026).pdf"), "My_CV_2026.pdf");
  assert.equal(safeFileName("../../etc/passwd"), "passwd");
  assert.equal(safeFileName("C:\\docs\\cv.pdf"), "cv.pdf");
  assert.equal(safeFileName("证书.pdf"), "document.pdf");
  assert.equal(safeFileName("Scan.JPEG"), "Scan.jpeg");
  assert.equal(safeFileName("noextension"), "noextension");
  assert.ok(safeFileName("a".repeat(200) + ".pdf").length <= 80);
});

test("today in UTC", () => {
  assert.equal(todayUtc(new Date("2026-10-22T23:30:00+05:30")), "2026-10-22");
});

test("reports must be one PDF of up to 25 MB", async () => {
  const { checkReportFile } = await import("../src/lib/checks.ts");
  assert.equal(checkReportFile({ mimeType: "application/pdf", name: "r.pdf", size: 5_000_000 }), null);
  assert.equal(checkReportFile({ mimeType: null, name: "Report.PDF", size: 1000 }), null);
  assert.match(checkReportFile({ mimeType: "image/jpeg", name: "photo.jpg", size: 1000 }), /one PDF/);
  assert.match(checkReportFile({ mimeType: "application/pdf", name: "big.pdf", size: 26 * 1024 * 1024 }), /25 MB/);
  assert.equal(checkReportFile({ mimeType: "application/pdf", name: "r.pdf", size: null }), null);
});

test("new password must be 8 or more characters and match its confirmation", () => {
  const rule = "Use at least 10 characters, with letters and numbers.";
  assert.equal(newPasswordProblem("short1", "short1"), rule);
  assert.equal(newPasswordProblem("longenough", "longenough"), rule, "letters only");
  assert.equal(newPasswordProblem("1234567890", "1234567890"), rule, "digits only");
  assert.equal(newPasswordProblem("longenough1", "longenougH1"), "The two passwords do not match.");
  assert.equal(newPasswordProblem("longenough1", "longenough1"), null);
});

test("reset code is 6 to 10 digits", () => {
  assert.equal(resetCodeProblem(" 123456 "), null);
  assert.equal(resetCodeProblem("1234567890"), null);
  assert.notEqual(resetCodeProblem("12345"), null);
  assert.notEqual(resetCodeProblem("12a456"), null);
});

test("phone numbers match what the database accepts", async () => {
  const { phoneProblem } = await import("../src/lib/checks.ts");
  assert.equal(phoneProblem(""), null);
  assert.equal(phoneProblem("+65 6123-4567"), null);
  assert.equal(phoneProblem("+91 (983) 560.9844"), null);
  assert.notEqual(phoneProblem("<script>"), null);
  assert.notEqual(phoneProblem("12345"), null);
  assert.notEqual(phoneProblem("1".repeat(33)), null);
});

test("web security policy is narrowed to the project's own Supabase address", async () => {
  const { narrowCsp } = await import("../scripts/web-csp.mjs");
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const out = narrowCsp(html, "https://abcd1234.supabase.co");
  assert.ok(!out.includes("*.supabase.co"));
  assert.ok(out.includes("connect-src 'self' https://abcd1234.supabase.co wss://abcd1234.supabase.co"));
  assert.ok(out.includes("frame-src https://abcd1234.supabase.co"));
  assert.equal(narrowCsp(html, "not a url"), html);
  assert.equal(narrowCsp(html, "http://localhost:54321"), html, "plain http is never added");
  assert.ok(html.includes("script-src 'self';"), "no inline or eval scripts allowed");
});

test("contact details in free text are flagged for admin", () => {
  assert.deepEqual(contactsInText("Master Mariner, 12 years on tankers, 40 SIRE inspections since 2015."), []);
  assert.deepEqual(contactsInText("Sailed on MT Example (IMO 9123456), 2010-2015."), []);
  assert.deepEqual(contactsInText("Write to capt.x@example.com"), ["an email address"]);
  assert.deepEqual(contactsInText("Call +91 98356 09844"), ["a phone number"]);
  assert.deepEqual(contactsInText("Tel (65) 6123-4567"), ["a phone number"]);
  assert.deepEqual(contactsInText("Ships 2010 - 2015"), []);
  assert.deepEqual(contactsInText("WhatsApp me"), ["a link or WhatsApp"]);
});
