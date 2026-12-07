import { translate, type MessageKey } from '@sp/messages';
import { renderModelToPdf } from './pdf';
import type { Form1002Data, Form1007Data, FormModel, OfficialFormsPort } from './ports';
import { writeXml, xmlDate, type XmlNode } from './xml';

const t = (key: MessageKey, params?: Record<string, string | number>): string => translate('ba', key, params);
const typeNumber = (code: string): string => String(Number(code));

/** Our own layout of the forms (the official ones are unavailable, Q-T-10); both the XML and the PDF come from it. */
export class OwnLayoutForms implements OfficialFormsPort {
  build1002(d: Form1002Data) {
    const nacin = d.xml.nacin;
    const xml = writeXml(['PRIJAVA_1002', [
      ['ZAGLAVLJE', [
        ['VRSTA_PRIJAVE', d.xml.vrstaPrijave], ['TIP_PRIJAVE', d.returnType], ['JIB', d.payerJib], ['SIFRA_OPSTINE', d.municipality],
        ['PORESKI_PERIOD_OD', xmlDate(d.from)], ['PORESKI_PERIOD_DO', xmlDate(d.to)], ['ISPLATNI_PERIOD_OD', xmlDate(d.from)], ['ISPLATNI_PERIOD_DO', xmlDate(d.to)],
        ['POSLODAVAC_KTI', undefined], ['NAMJENA_PRIJAVE', d.xml.namjena], ['ISPLATA_PRIMANJA', d.xml.isplata], ['NACIN_OBAVLJANJA_SDJELATNOSTI', nacin], ['PO_NALOGU_INSPEKTORA', undefined],
      ]],
      ['OBAVEZA', d.liabilities.map<XmlNode>((l) => ['STAVKA', [['VRSTA_PRIHODA', l.revenueCode], ['IZNOS_OBAVEZE', l.amount], ['SIFRA_OPSTINE', d.municipality]]])],
      ['DL6', d.rows.map<XmlNode>((r) => ['STAVKA', [
        ['IME_PREZIME', r.name], ['JMBG', r.jmbg], ['SIFRA_OPSTINE', r.municipality], ['RADNI_SATI', String(r.hours)], ['OSNOVICA_ZA_VI6', r.base],
        ['DOPRINOS_PIO', r.pio], ['DOPRINOS_ZO', r.zo], ['DOPRINOS_DZ', r.dz], ['DOPRINOS_ZN', r.zn], ['UKUPNI_DOPRINOSI', r.total], ['TIP_POSEBNE_ISPLATE', typeNumber(r.typeCode)],
      ]])],
    ]]);
    const model: FormModel = {
      code: '1002', title: t('form1002.title'), notice: t('form.layout_notice'),
      sections: [
        {
          heading: t('form1002.sec_payer'),
          fields: [
            { label: t('form1002.payer_jib'), value: d.payerJib }, { label: t('form1002.submitter_jib'), value: d.submitterJib },
            { label: t('form1002.name'), value: d.name }, { label: t('form1002.address'), value: d.address },
            { label: t('form1002.phone'), value: d.phone }, { label: t('form1002.email'), value: d.email },
            { label: t('form1002.municipality'), value: d.municipality }, { label: t('form1002.return_type'), value: d.returnType === 'O' ? t('form.return_original') : t('form.return_amended') },
            { label: t('form1002.tax_period'), value: `${xmlDate(d.from)} - ${xmlDate(d.to)}` }, { label: t('form1002.payment_period'), value: `${xmlDate(d.from)} - ${xmlDate(d.to)}` },
            { label: t('form1002.purpose'), value: t('form1002.purpose_value') },
          ],
        },
      ],
      tables: [
        {
          heading: t('form1002.sec_dl6'),
          columns: [t('form1002.c_name'), t('form1002.c_jmbg'), t('form1002.c_period'), t('form1002.c_hours'), t('form1002.c_base'), 'PIO', 'ZO', 'DZ', 'ZN', t('form1002.c_total'), t('form1002.c_type')],
          rows: d.rows.map((r) => [r.name, r.jmbg, `${xmlDate(r.from)}-${xmlDate(r.to)}`, String(r.hours), r.base, r.pio, r.zo, r.dz, r.zn, r.total, r.typeCode]),
        },
        {
          heading: t('form1002.sec_liability'),
          columns: [t('form1002.c_revenue_code'), t('form1002.c_amount'), t('form1002.c_municipality')],
          rows: d.liabilities.map((l) => [l.revenueCode.padStart(10, '0'), l.amount, d.municipality]),
        },
      ],
    };
    return { xml, model };
  }

  build1007(d: Form1007Data) {
    const xml = writeXml(['PRIJAVA_1007', [
      ['ZAGLAVLJE', [
        ['VRSTA_PRIJAVE', d.xml.vrstaPrijave], ['TIP_PRIJAVE', d.returnType], ['JIB', d.jibOrJmb], ['NAZIV', d.name], ['ADRESA', d.address], ['SIFRA_OPSTINE', d.municipality],
        ['TELEFON', d.phone], ['EMAIL', d.email], ['PORESKI_PERIOD_OD', xmlDate(d.from)], ['PORESKI_PERIOD_DO', xmlDate(d.to)],
      ]],
      ['PODACI', [['PRIHOD_MJESECA', d.income], ['POREZ', d.tax], ['KONTROLNI_POREZ', d.controlTax], ['POREZ_ZA_UPLATU', d.due]]],
    ]]);
    const model: FormModel = {
      code: '1007', title: t('form1007.title'), notice: t('form.layout_notice'),
      sections: [
        {
          heading: t('form1007.sec_taxpayer'),
          fields: [
            { label: t('form1007.jib'), value: d.jibOrJmb }, { label: t('form1007.name'), value: d.name }, { label: t('form1007.address'), value: d.address },
            { label: t('form1007.return_type'), value: d.returnType === 'O' ? t('form.return_original') : t('form.return_amended') }, { label: t('form1007.municipality'), value: d.municipality },
            { label: t('form1007.phone'), value: d.phone }, { label: t('form1007.email'), value: d.email }, { label: t('form1007.period'), value: `${xmlDate(d.from)} - ${xmlDate(d.to)}` },
          ],
        },
        {
          heading: t('form1007.sec_calc'),
          fields: [
            { label: t('form1007.row1'), value: d.income }, { label: t('form1007.row2'), value: d.tax }, { label: t('form1007.row3'), value: d.controlTax }, { label: t('form1007.row4'), value: d.due },
          ],
        },
      ],
      tables: [],
    };
    return { xml, model };
  }

  renderPdf(model: FormModel): Promise<Buffer> {
    return renderModelToPdf(model);
  }
}
