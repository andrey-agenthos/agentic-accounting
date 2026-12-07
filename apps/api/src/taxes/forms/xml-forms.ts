import type { Form1002Data, Form1007Data } from './ports';
import { writeXml, xmlDate, type XmlNode } from './xml';

const typeNumber = (code: string): string => String(Number(code));

/**
 * The XML of form 1002: element names, order and constants of the e-filing XML of the previous app
 * (`buildRsSpForm1002Xml`), byte-compatible after whitespace. Constants come from config `rs.forms.1002.xml.*`.
 */
export function build1002Xml(d: Form1002Data): string {
  return writeXml(['PRIJAVA_1002', [
    ['ZAGLAVLJE', [
      ['VRSTA_PRIJAVE', d.xml.vrstaPrijave], ['TIP_PRIJAVE', d.returnType], ['JIB', d.payerJib], ['SIFRA_OPSTINE', d.municipality],
      ['PORESKI_PERIOD_OD', xmlDate(d.from)], ['PORESKI_PERIOD_DO', xmlDate(d.to)], ['ISPLATNI_PERIOD_OD', xmlDate(d.from)], ['ISPLATNI_PERIOD_DO', xmlDate(d.to)],
      ['POSLODAVAC_KTI', undefined], ['NAMJENA_PRIJAVE', d.xml.namjena], ['ISPLATA_PRIMANJA', d.xml.isplata], ['NACIN_OBAVLJANJA_SDJELATNOSTI', d.xml.nacin], ['PO_NALOGU_INSPEKTORA', undefined],
    ]],
    ['OBAVEZA', d.liabilities.map<XmlNode>((l) => ['STAVKA', [['VRSTA_PRIHODA', l.revenueCode], ['IZNOS_OBAVEZE', l.amount], ['SIFRA_OPSTINE', d.municipality]]])],
    ['DL6', d.rows.map<XmlNode>((r) => ['STAVKA', [
      ['IME_PREZIME', r.name], ['JMBG', r.jmbg], ['SIFRA_OPSTINE', r.municipality], ['RADNI_SATI', String(r.hours)], ['OSNOVICA_ZA_VI6', r.base],
      ['DOPRINOS_PIO', r.pio], ['DOPRINOS_ZO', r.zo], ['DOPRINOS_DZ', r.dz], ['DOPRINOS_ZN', r.zn], ['UKUPNI_DOPRINOSI', r.total], ['TIP_POSEBNE_ISPLATE', typeNumber(r.typeCode)],
    ]])],
  ]]);
}

/**
 * The XML of form 1007. The previous app has none (its 1007 is print only), so no official element list is known:
 * this layout is ours and is NOT verified against the e-filing system (business Q-FO-03; see the hand-over notes).
 */
export function build1007Xml(d: Form1007Data): string {
  return writeXml(['PRIJAVA_1007', [
    ['ZAGLAVLJE', [
      ['VRSTA_PRIJAVE', d.xml.vrstaPrijave], ['TIP_PRIJAVE', d.returnType], ['JIB', d.jibOrJmb], ['NAZIV', d.name], ['ADRESA', d.address], ['SIFRA_OPSTINE', d.municipality],
      ['TELEFON', d.phone], ['EMAIL', d.email], ['PORESKI_PERIOD_OD', xmlDate(d.from)], ['PORESKI_PERIOD_DO', xmlDate(d.to)],
    ]],
    ['PODACI', [['PRIHOD_MJESECA', d.income], ['POREZ', d.tax], ['KONTROLNI_POREZ', d.controlTax], ['POREZ_ZA_UPLATU', d.due]]],
  ]]);
}
