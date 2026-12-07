import type { Slip } from '@sp/domain';

export const OFFICIAL_FORMS = Symbol('OFFICIAL_FORMS');

export type ReturnType = 'O' | 'I';

export type Dl6Row = {
  name: string; jmbg: string; municipality: string; from: string; to: string; hours: number;
  base: string; pio: string; zo: string; dz: string; zn: string; total: string; typeCode: string; activity: 'PRIMARY' | 'SUPPLEMENTARY' | 'ADDITIONAL';
};
export type Form1002Data = {
  returnType: ReturnType;
  payerJib: string; submitterJib: string; name: string; address: string; phone: string; email: string; municipality: string;
  from: string; to: string;
  /** `YYYY-MM-DD` the return is filed (box 10 of the form); the service takes it from the clock. */
  submissionDate: string;
  municipalityName: string;
  /** Activity of the SP in the month (box 2): the one with the largest base. */
  activity: Dl6Row['activity'];
  rows: Dl6Row[];
  liabilities: { revenueCode: string; amount: string }[];
  /** XML constants (config `rs.forms.1002.xml.*`). */
  xml: { vrstaPrijave: string; namjena: string; isplata: string; nacin: string };
};
export type Form1007Data = {
  returnType: ReturnType;
  jibOrJmb: string; name: string; address: string; municipality: string; phone: string; email: string;
  from: string; to: string; income: string; tax: string; controlTax: string; due: string;
  /** Box 4 is always `osnovna` on an original return and `izmijenjena` on an amended one; the base-return barcode is not known to us. */
  baseReportBarcode: string;
  xml: { vrstaPrijave: string };
};

/** A form of our own layout as plain data: labelled fields and tables. The golden tests pin it, the PDF only draws it. */
export type FormModel = {
  code: '1002' | '1007';
  title: string;
  notice: string;
  sections: { heading: string; fields: { label: string; value: string }[] }[];
  tables: { heading: string; columns: string[]; rows: string[][] }[];
};

/** A form in the layout of the Tax Administration: the data it is drawn from, nothing else. */
export type OfficialFormModel = { official: true; code: '1002'; data: Form1002Data } | { official: true; code: '1007'; data: Form1007Data };
export type FormDocument = FormModel | OfficialFormModel;
export const isOfficialModel = (m: FormDocument): m is OfficialFormModel => 'official' in m;

/**
 * The seam to the layouts (business Q-T-10). `OfficialLayoutForms` draws the official forms 1002 and 1007 and the
 * slips; `OwnLayoutForms` is our own layout and stays selectable (`FORMS_LAYOUT=own`). Both write the same XML.
 */
export interface OfficialFormsPort {
  build1002(data: Form1002Data): { xml: string; model: FormDocument };
  build1007(data: Form1007Data): { xml: string; model: FormDocument };
  renderPdf(model: FormDocument): Promise<Buffer>;
  /** One A4 PDF with the given slips (one or two per page). */
  renderSlips(slips: readonly Slip[]): Promise<Buffer>;
}
