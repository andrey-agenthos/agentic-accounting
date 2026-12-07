import { translate, type MessageKey } from '@sp/messages';
import type { Slip } from '@sp/domain';
import { renderModelToPdf } from './pdf';
import { renderSlipsPdf } from './official/slip';
import { isOfficialModel, type Form1002Data, type Form1007Data, type FormDocument, type FormModel, type OfficialFormsPort } from './ports';
import { xmlDate } from './xml';
import { build1002Xml, build1007Xml } from './xml-forms';

const t = (key: MessageKey, params?: Record<string, string | number>): string => translate('ba', key, params);

/** Our own PDF layout of the forms, kept selectable next to the official one (`FORMS_LAYOUT=own`); the XML is the shared one. */
export class OwnLayoutForms implements OfficialFormsPort {
  build1002(d: Form1002Data) {
    const xml = build1002Xml(d);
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
    const xml = build1007Xml(d);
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

  renderPdf(model: FormDocument): Promise<Buffer> {
    if (isOfficialModel(model)) throw new Error('OwnLayoutForms cannot draw an official-layout model');
    return renderModelToPdf(model);
  }

  /** The slip is the standard payment order in either layout. */
  renderSlips(slips: readonly Slip[]): Promise<Buffer> {
    return renderSlipsPdf(slips);
  }
}
