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
  rows: Dl6Row[];
  liabilities: { revenueCode: string; amount: string }[];
  /** XML constants (config `rs.forms.1002.xml.*`). */
  xml: { vrstaPrijave: string; namjena: string; isplata: string; nacin: string };
};
export type Form1007Data = {
  returnType: ReturnType;
  jibOrJmb: string; name: string; address: string; municipality: string; phone: string; email: string;
  from: string; to: string; income: string; tax: string; controlTax: string; due: string;
  xml: { vrstaPrijave: string };
};

/** A rendered form as plain data: labelled fields and tables. The golden tests pin it, the PDF only draws it. */
export type FormModel = {
  code: '1002' | '1007';
  title: string;
  notice: string;
  sections: { heading: string; fields: { label: string; value: string }[] }[];
  tables: { heading: string; columns: string[]; rows: string[][] }[];
};

/**
 * The seam to the official layouts (business Q-T-10): the layouts and XML schemas of the RS tax authority are not
 * available at build time. `OwnLayoutForms` is our own layout; an adapter for the official one replaces it here.
 */
export interface OfficialFormsPort {
  build1002(data: Form1002Data): { xml: string; model: FormModel };
  build1007(data: Form1007Data): { xml: string; model: FormModel };
  renderPdf(model: FormModel): Promise<Buffer>;
}
