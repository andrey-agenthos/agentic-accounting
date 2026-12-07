import { renderToBuffer, Document } from '@react-pdf/renderer';
import type { Slip } from '@sp/domain';
import { isOfficialModel, type Form1002Data, type Form1007Data, type FormDocument, type OfficialFormsPort } from '../ports';
import { build1002Xml, build1007Xml } from '../xml-forms';
import { registerFonts } from './fonts';
import { Form1002Page1, Form1002Page2 } from './form-1002';
import { Form1007Doc } from './form-1007';
import { renderSlipsPdf } from './slip';

/** The official layouts of the Tax Administration: forms 1002 (two pages) and 1007, and the payment slips. */
export class OfficialLayoutForms implements OfficialFormsPort {
  build1002(data: Form1002Data) {
    return { xml: build1002Xml(data), model: { official: true, code: '1002', data } as const };
  }

  build1007(data: Form1007Data) {
    return { xml: build1007Xml(data), model: { official: true, code: '1007', data } as const };
  }

  async renderPdf(model: FormDocument): Promise<Buffer> {
    if (!isOfficialModel(model)) throw new Error('OfficialLayoutForms draws official-layout models only');
    registerFonts();
    const doc = model.code === '1002'
      ? <Document title="Obrazac 1002" author="SP"><Form1002Page1 d={model.data} /><Form1002Page2 d={model.data} /></Document>
      : <Document title="Obrazac 1007" author="SP"><Form1007Doc d={model.data} /></Document>;
    return renderToBuffer(doc);
  }

  renderSlips(slips: readonly Slip[]): Promise<Buffer> {
    return renderSlipsPdf(slips);
  }
}
