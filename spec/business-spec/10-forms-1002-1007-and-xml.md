# 10 · Official forms: Obrazac 1002 (contributions), Obrazac 1007 (income tax), XML, slips

> Depends on: 02, 15. Used by: 08 (email attachments), 06 (XML download per SP).
> As-is: the current app builds 1002 (PDF + XML) and 1007 (PDF only) for one SP, client-side, via raster screenshots. **New:** server-side text PDFs, reusable in emails, plus the per-SP XML download for the accountant.

## 10.1 Obrazac 1002: monthly contributions return (SP, DL6 annex)
One per SP per month with a contribution obligation.

Data mapping:
| Form field | Source |
|---|---|
| JIB of the payer (employer) | SP JIB (digits), else JMBG |
| JIB of the submitter | SP JMBG, else JIB (decided Q-FO-01: the firm e-files on the SP's behalf; the SP stays the taxpayer in the form) |
| Name and address of the payer | SP business name; business street address + ", " + city |
| Phone, email | SP phone; SP contact email |
| Municipality code | 3 digits from the SP's municipality (02.7) |
| Tax period from/to | 01.MM.YYYY (or the registration/closing day for a prorated month) to the last day (or the closing day) |
| Payment period from/to | same as the tax period |
| Purpose of the return | Doprinosi |
| DL6 row 1 | Name (person), JMBG, municipality, hours (`rs.forms.1002.hours_full_month` seed 176; prorated month: weekdays × 8), base (contribution base), PIO, ZO, DZ, ZN (=ZZ), total, special-payment type code (PRIMARY `046`, others `058`; config `rs.forms.1002.dl6_type.<activity>`) |
| Liability section | Revenue code (10-digit padded; `rs.revenue_code.contributions.*`), amount = DL6 total, municipality |
**Fix of the current bug:** page 1 rows 9-10 print the totals (today they print blank).

### XML (kept from the current app; decided Q-FO-02: tested with golden files that the PU RS portal has accepted; validated against an official XSD only if one is published)
```
<?xml version="1.0" encoding="UTF-8"?>
<PRIJAVA_1002>
 <ZAGLAVLJE>
  <VRSTA_PRIJAVE>MPO1</VRSTA_PRIJAVE>
  <TIP_PRIJAVE>O</TIP_PRIJAVE>               <!-- O osnovna, I izmijenjena (new: selectable) -->
  <JIB>…</JIB><SIFRA_OPSTINE>…</SIFRA_OPSTINE>
  <PORESKI_PERIOD_OD>dd.MM.yyyy</PORESKI_PERIOD_OD><PORESKI_PERIOD_DO>…</PORESKI_PERIOD_DO>
  <ISPLATNI_PERIOD_OD>…</ISPLATNI_PERIOD_OD><ISPLATNI_PERIOD_DO>…</ISPLATNI_PERIOD_DO>
  <POSLODAVAC_KTI/>
  <NAMJENA_PRIJAVE>2</NAMJENA_PRIJAVE>
  <ISPLATA_PRIMANJA>3</ISPLATA_PRIMANJA>
  <NACIN_OBAVLJANJA_SDJELATNOSTI>1|2|3</NACIN_OBAVLJANJA_SDJELATNOSTI>  <!-- PRIMARY 1, SUPPLEMENTARY 2, ADDITIONAL 3 -->
  <PO_NALOGU_INSPEKTORA/>
 </ZAGLAVLJE>
 <OBAVEZA><STAVKA><VRSTA_PRIHODA>712199</VRSTA_PRIHODA><IZNOS_OBAVEZE>509.74</IZNOS_OBAVEZE><SIFRA_OPSTINE/></STAVKA></OBAVEZA>
 <DL6><STAVKA>
  <IME_PREZIME/><JMBG/><SIFRA_OPSTINE/><RADNI_SATI/><OSNOVICA_ZA_VI6/>
  <DOPRINOS_PIO/><DOPRINOS_ZO/><DOPRINOS_DZ/><DOPRINOS_ZN/><UKUPNI_DOPRINOSI/><TIP_POSEBNE_ISPLATE/>
 </STAVKA></DL6>
</PRIJAVA_1002>
```
Decimals use a dot with 2 decimals. Dates are `dd.MM.yyyy`. Text is XML-escaped. `IZNOS_OBAVEZE` is the DL6 total. Every constant tag value above is config `rs.forms.1002.xml.*`.

## 10.2 Obrazac 1007: monthly income tax return of a small entrepreneur
One per SP per month with an income-tax obligation (income > 0).
Section 1: JIB/JMB (13 boxes), name, address, return type (osnovna/izmijenjena), municipality code, phone, email, tax period 01.MM.YY - last day.
Section 2: row 1 income of the month, row 2 tax (from the stored obligation), row 3 control tax (0), row 4 = row 2 − row 3.
PDF **and XML** in the MVP (decided Q-FO-03), built like the 1002 XML (10.4): per SP per month, and in the bulk ZIP. The XML layout comes from the RS tax authority's e-filing specification (fetched at build time) and is covered by golden-file tests.

## 10.3 Payment slips (uplatnice)
Layout: the standard BiH payment order (nalog za uplatu, A4 with 1-3 slips per page). Fields per 02.6.2. One PDF per SP per month containing: the contributions slip, the income-tax slip (if > 0), and the service-fee slip (slice 08). A **QR code** on each slip for mobile banking is in the MVP (decided Q-FO-04). It carries recipient name and account, amount, revenue code, municipality, budget org, reference, payer ID and purpose. Payload format: config `slip.qr.format`. The builder must confirm which format the main RS banks' mobile apps read (test with at least 3 banks) before enabling `slip.qr.enabled`. Until then the slip prints without QR.

## 10.4 Per-SP contributions XML download (accountant)
- From the accountant monthly overview (slice 06): row action "XML 1002" downloads `1002_{JIB}_{YYYY}-{MM}.xml`. Bulk "Preuzmi XML za sve (ZIP)" for the selected SPs and month.
- Available when the month's contribution obligation exists. If data is missing (JMBG, municipality), the download is blocked with the list of missing fields.
- The download is logged (who, when, which SPs). The overview shows "XML preuzet 07.12." per SP.
- Amended return (izmijenjena prijava): if the obligation changed after an XML was downloaded, the row shows "Promijenjeno nakon preuzimanja" and offers the XML with `TIP_PRIJAVE = I`.

## 10.5 Acceptance
- AC-10.1 The XML for an SP with PRIMARY activity for October 2026 contains VRSTA_PRIHODA 712199, IZNOS_OBAVEZE 509.74, a DL6 row with base 1644.30 and TIP_POSEBNE_ISPLATE 46.
- AC-10.2 A golden-file test: the XML for the fixture SP equals the committed reference byte for byte.
- AC-10.3 The ZIP for 30 SPs builds in < 10 s and skips (and lists) SPs with missing data.
- AC-10.4 Slip PDFs never contain an empty recipient account.
