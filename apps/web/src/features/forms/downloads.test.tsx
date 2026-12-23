import { I18nProvider } from '@sp/messages/react';
import { createT } from '@sp/messages';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ObligationFormsMenu } from './downloads';

// The line on the panel is a charge of the month (`obligation`); the form belongs to the tax obligation behind it
// (`tax_obligation`), with an id of its own. Once the menu posted the charge's id and every download answered 404.
const CHARGE_ID = '00000000-0000-7000-8000-00000000c001';
const TAX_ID = '00000000-0000-7000-8000-00000000d001';
const SP = '00000000-0000-7000-8000-000000000004';

const api = vi.hoisted(() => ({ listForms: vi.fn(), downloadForm: vi.fn(), downloadSlips: vi.fn(), saveFormFile: vi.fn() }));
vi.mock('@/api', () => api);
vi.mock('../statements/use-role', () => ({ useCan: () => () => true }));

const t = createT('ba');
const file = { filename: 'f.pdf', content_type: 'application/pdf', data_base64: '', return_type: 'O' };
const formRow = (over: Record<string, unknown> = {}) => ({
  id: TAX_ID, obligation_id: TAX_ID, form: '1002', kind: 'CONTRIBUTIONS', period_year: 2026, period_month: 11, amount: '509.74', state: 'OPEN',
  missing: [], last_pdf_at: null, last_xml_at: null, changed_after_download: false, ...over,
});

function show(kind = 'CONTRIBUTIONS') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <I18nProvider locale="ba" setLocale={() => undefined}>
      <QueryClientProvider client={qc}>
        <ObligationFormsMenu spId={SP} obligation={{ id: CHARGE_ID, kind, period: '2026-11' }} />
      </QueryClientProvider>
    </I18nProvider>,
  );
}

async function choose(item: string) {
  const trigger = await screen.findByRole('button', { name: new RegExp(`^${t('forms.download')}`) });
  await waitFor(() => expect(trigger).toBeEnabled());
  fireEvent.keyDown(trigger, { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
}

beforeEach(() => {
  vi.clearAllMocks();
  api.listForms.mockResolvedValue({ items: [formRow()], total: 1 });
  api.downloadForm.mockResolvedValue(file);
  api.downloadSlips.mockResolvedValue(file);
});

describe('ObligationFormsMenu', () => {
  it('asks for the form of the line\'s month', async () => {
    show();
    await waitFor(() => expect(api.listForms).toHaveBeenCalled());
    expect(api.listForms).toHaveBeenCalledWith(SP, { first: 1, filter: { and: [{ period_year: { eq: 2026 } }, { period_month: { eq: 11 } }, { form: { eq: '1002' } }] } });
  });

  it('downloads the slips with the tax obligation id, not the id of the charge', async () => {
    show();
    await choose(t('forms.download_slips'));
    await waitFor(() => expect(api.downloadSlips).toHaveBeenCalledWith(SP, TAX_ID));
  });

  it.each([['forms.download_pdf', 'PDF'], ['forms.download_xml', 'XML']] as const)('downloads %s with the tax obligation id', async (key, format) => {
    show();
    await choose(t(key));
    await waitFor(() => expect(api.downloadForm).toHaveBeenCalledWith(SP, TAX_ID, format, 'O'));
  });

  it('stays disabled until the form row is known, so no request can go out with the charge id', () => {
    api.listForms.mockReturnValue(new Promise(() => undefined));
    show();
    expect(screen.getByRole('button', { name: new RegExp(`^${t('forms.download')}`) })).toBeDisabled();
  });

  it('shows nothing when the month has no form, and nothing for a charge without a return', async () => {
    api.listForms.mockResolvedValue({ items: [], total: 0 });
    const { container } = show();
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(show('SERVICE_FEE').container).toBeEmptyDOMElement();
  });
});
